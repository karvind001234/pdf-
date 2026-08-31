const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const {
  PDFDocument,
  PDFName,
  PDFString,
  PDFArray,
  rgb,
  degrees,
} = require("pdf-lib");

const TEMP_DIR = path.join(__dirname, "..", "temp");

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 1024 * 1024 * 50 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      resolve(stdout);
    });
  });
}

function uniquePath(userId, suffix) {
  return path.join(TEMP_DIR, `${userId}_${Date.now()}_${suffix}`);
}

// ---------- RENAME ----------
function renamePdf(filePath, newBaseName) {
  const safeName = newBaseName.replace(/[^a-zA-Z0-9 _\-\.]/g, "").trim() || "renamed";
  const newPath = path.join(TEMP_DIR, `${Date.now()}_${safeName}.pdf`);
  fs.copyFileSync(filePath, newPath);
  return { newPath, newFileName: `${safeName}.pdf` };
}

// ---------- INFO ----------
async function getPdfInfo(filePath) {
  const bytes = fs.readFileSync(filePath);
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const stats = fs.statSync(filePath);

  // Strip URLs and parenthetical links from creator string
  const rawCreator = pdfDoc.getCreator() || "Unknown";
  const cleanCreator = rawCreator
    .replace(/\s*\(https?:\/\/[^\)]*\)/gi, "")  // remove (https://...)
    .replace(/https?:\/\/\S+/gi, "")             // remove bare URLs
    .trim() || "Unknown";

  return {
    pageCount: pdfDoc.getPageCount(),
    sizeMb: (stats.size / (1024 * 1024)).toFixed(2),
    creator: cleanCreator,
    producer: pdfDoc.getProducer() || "Unknown",
    title: pdfDoc.getTitle() || "N/A",
    author: pdfDoc.getAuthor() || "N/A",
    creationDate: pdfDoc.getCreationDate()
      ? pdfDoc.getCreationDate().toISOString()
      : "Unknown",
  };
}

// ---------- TO IMAGES ----------
function pdfToImages(filePath, userId) {
  return new Promise((resolve, reject) => {
    const outPrefix = path.join(TEMP_DIR, `${userId}_${Date.now()}_page`);
    execFile("pdftoppm", ["-png", "-r", "150", filePath, outPrefix], (err) => {
      if (err) return reject(err);
      const dir = fs.readdirSync(TEMP_DIR);
      const generated = dir
        .filter((f) => f.startsWith(path.basename(outPrefix)))
        .sort()
        .map((f) => path.join(TEMP_DIR, f));
      if (generated.length === 0) return reject(new Error("No images were generated"));
      resolve(generated);
    });
  });
}

// ---------- COMPRESS ----------
async function compressPdf(filePath, userId) {
  const outPath = uniquePath(userId, "compressed.pdf");
  await run("qpdf", [
    "--compress-streams=y",
    "--recompress-flate",
    "--object-streams=generate",
    filePath,
    outPath,
  ]);
  return outPath;
}

// ---------- EXTRACT TEXT ----------
async function extractText(filePath) {
  return run("pdftotext", ["-layout", filePath, "-"]);
}

// ---------- MERGE ----------
async function mergePdfs(filePaths, userId) {
  const outPath = uniquePath(userId, "merged.pdf");
  await run("pdftk", [...filePaths, "cat", "output", outPath]);
  return outPath;
}

// ---------- Page range helpers ----------
async function getPageCount(filePath) {
  const bytes = fs.readFileSync(filePath);
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  return pdfDoc.getPageCount();
}

// Parses "1,3,5-7" into a sorted, deduped array of page numbers
function parseRangeStr(rangeStr, maxPages) {
  const pages = new Set();
  const parts = rangeStr.split(",").map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    if (part.includes("-")) {
      const [a, b] = part.split("-").map((n) => parseInt(n.trim(), 10));
      if (!isNaN(a) && !isNaN(b)) {
        for (let i = Math.min(a, b); i <= Math.max(a, b); i++) {
          if (i >= 1 && i <= maxPages) pages.add(i);
        }
      }
    } else {
      const n = parseInt(part, 10);
      if (!isNaN(n) && n >= 1 && n <= maxPages) pages.add(n);
    }
  }
  return [...pages].sort((a, b) => a - b);
}

// ---------- SPLIT ----------
async function splitPdf(filePath, rangeInput, userId) {
  const maxPages = await getPageCount(filePath);
  const outputs = [];

  if (rangeInput.trim().toLowerCase() === "each") {
    for (let i = 1; i <= maxPages; i++) {
      const outPath = uniquePath(userId, `page_${i}.pdf`);
      await run("qpdf", [filePath, "--pages", ".", String(i), "--", outPath]);
      outputs.push(outPath);
    }
    return outputs;
  }

  const groups = rangeInput.split(",").map((p) => p.trim()).filter(Boolean);
  for (let i = 0; i < groups.length; i++) {
    const outPath = uniquePath(userId, `split_${i + 1}.pdf`);
    await run("qpdf", [filePath, "--pages", ".", groups[i], "--", outPath]);
    outputs.push(outPath);
  }
  return outputs;
}

// ---------- EXTRACT PAGES ----------
async function extractPages(filePath, rangeStr, userId) {
  const outPath = uniquePath(userId, "extracted.pdf");
  await run("qpdf", [filePath, "--pages", ".", rangeStr, "--", outPath]);
  return outPath;
}

// ---------- DELETE PAGES ----------
async function deletePages(filePath, rangeStr, userId) {
  const maxPages = await getPageCount(filePath);
  const toDelete = new Set(parseRangeStr(rangeStr, maxPages));
  const keep = [];
  for (let i = 1; i <= maxPages; i++) {
    if (!toDelete.has(i)) keep.push(i);
  }
  if (keep.length === 0) throw new Error("Sab pages delete nahi kar sakte, kam se kam 1 page rakhein.");
  const outPath = uniquePath(userId, "deleted.pdf");
  await run("qpdf", [filePath, "--pages", ".", keep.join(","), "--", outPath]);
  return outPath;
}

// ---------- ROTATE ----------
async function rotatePdf(filePath, degreesVal, userId) {
  const outPath = uniquePath(userId, "rotated.pdf");
  await run("qpdf", [filePath, `--rotate=+${degreesVal}:1-z`, outPath]);
  return outPath;
}

// ---------- WATERMARK ----------
async function addWatermark(filePath, text, userId) {
  const bytes = fs.readFileSync(filePath);
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();
  const font = await pdfDoc.embedFont("Helvetica");

  for (const page of pages) {
    const { width, height } = page.getSize();
    page.drawText(text, {
      x: width / 2 - (text.length * 6),
      y: height / 2,
      size: 40,
      font,
      color: rgb(0.6, 0.6, 0.6),
      opacity: 0.35,
      rotate: degrees(45),
    });
  }

  const outBytes = await pdfDoc.save();
  const outPath = uniquePath(userId, "watermarked.pdf");
  fs.writeFileSync(outPath, outBytes);
  return outPath;
}

// ---------- GRAYSCALE ----------
async function toGrayscale(filePath, userId) {
  const images = await pdfToImages(filePath, userId);
  const grayImages = [];
  for (const img of images) {
    const grayPath = img.replace(".png", "_gray.png");
    await run("convert", [img, "-colorspace", "Gray", grayPath]);
    grayImages.push(grayPath);
    fs.unlink(img, () => {});
  }
  const outPath = uniquePath(userId, "grayscale.pdf");
  await run("img2pdf", [...grayImages, "-o", outPath]);
  grayImages.forEach((p) => fs.unlink(p, () => {}));
  return outPath;
}

// ---------- DARK MODE ----------
async function toDarkMode(filePath, userId) {
  const images = await pdfToImages(filePath, userId);
  const darkImages = [];
  for (const img of images) {
    const darkPath = img.replace(".png", "_dark.png");
    await run("convert", [img, "-negate", darkPath]);
    darkImages.push(darkPath);
    fs.unlink(img, () => {});
  }
  const outPath = uniquePath(userId, "darkmode.pdf");
  await run("img2pdf", [...darkImages, "-o", outPath]);
  darkImages.forEach((p) => fs.unlink(p, () => {}));
  return outPath;
}

// ---------- ADD LINK ----------
async function addLink(filePath, url, userId) {
  const bytes = fs.readFileSync(filePath);
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();
  const font = await pdfDoc.embedFont("Helvetica");

  for (const page of pages) {
    const { width } = page.getSize();
    const label = "Click here: " + url;

    page.drawText(label, {
      x: 40,
      y: 20,
      size: 9,
      font,
      color: rgb(0.1, 0.3, 0.9),
    });

    const linkAnnotation = pdfDoc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [40, 15, width - 40, 30],
      Border: [0, 0, 0],
      A: {
        Type: "Action",
        S: "URI",
        URI: PDFString.of(url),
      },
    });
    const linkRef = pdfDoc.context.register(linkAnnotation);

    const existingAnnots = page.node.lookup(PDFName.of("Annots"), PDFArray);
    if (existingAnnots) {
      existingAnnots.push(linkRef);
    } else {
      page.node.set(PDFName.of("Annots"), pdfDoc.context.obj([linkRef]));
    }
  }

  const outBytes = await pdfDoc.save();
  const outPath = uniquePath(userId, "linked.pdf");
  fs.writeFileSync(outPath, outBytes);
  return outPath;
}

// ---------- REMOVE LINKS ----------
async function removeLinks(filePath, userId) {
  const bytes = fs.readFileSync(filePath);
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();

  for (const page of pages) {
    const annots = page.node.lookup(PDFName.of("Annots"), PDFArray);
    if (!annots) continue;

    const kept = [];
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i);
      const dict = pdfDoc.context.lookup(ref);
      const subtype = dict && dict.get && dict.get(PDFName.of("Subtype"));
      if (!subtype || subtype.toString() !== "/Link") {
        kept.push(ref);
      }
    }
    page.node.set(PDFName.of("Annots"), pdfDoc.context.obj(kept));
  }

  const outBytes = await pdfDoc.save();
  const outPath = uniquePath(userId, "nolinks.pdf");
  fs.writeFileSync(outPath, outBytes);
  return outPath;
}

// ---------- PROTECT (add password) ----------
async function protectPdf(filePath, password, userId) {
  const outPath = uniquePath(userId, "protected.pdf");
  await run("qpdf", [
    "--encrypt",
    password,
    password,
    "256",
    "--",
    filePath,
    outPath,
  ]);
  return outPath;
}

// ---------- PDF TO DOC ----------
async function pdfToDoc(filePath, userId) {
  const outDir = TEMP_DIR;
  await run("soffice", [
    "--headless",
    "--infilter=writer_pdf_import",
    "--convert-to",
    "docx",
    "--outdir",
    outDir,
    filePath,
  ]);
  const base = path.basename(filePath, ".pdf");
  const expected = path.join(outDir, `${base}.docx`);
  if (!fs.existsSync(expected)) {
    throw new Error("DOCX conversion output not found");
  }
  const finalPath = uniquePath(userId, "converted.docx");
  fs.renameSync(expected, finalPath);
  return finalPath;
}

// ---------- COMPRESS WITH LEVEL ----------
async function compressPdfLevel(filePath, userId, extraArgs = []) {
  const outPath = uniquePath(userId, "compressed.pdf");
  await run("qpdf", [...extraArgs, filePath, outPath]);
  return outPath;
}

// ---------- UNLOCK PDF (remove password) ----------
async function unlockPdf(filePath, userId) {
  const outPath = uniquePath(userId, "unlocked.pdf");
  // qpdf with empty password attempt — works for owner-locked or no-password encrypted PDFs
  await run("qpdf", ["--decrypt", filePath, outPath]);
  return outPath;
}

// ---------- EDIT METADATA ----------
async function editMetadata(filePath, metadata, userId) {
  const bytes = fs.readFileSync(filePath);
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });

  if (metadata.title !== undefined) pdfDoc.setTitle(metadata.title);
  if (metadata.author !== undefined) pdfDoc.setAuthor(metadata.author);
  if (metadata.subject !== undefined) pdfDoc.setSubject(metadata.subject);
  if (metadata.keywords !== undefined) pdfDoc.setKeywords([metadata.keywords]);

  const outBytes = await pdfDoc.save();
  const outPath = uniquePath(userId, "metadata.pdf");
  fs.writeFileSync(outPath, outBytes);
  return outPath;
}

// ---------- CONVERT ANY FILE TO PDF ----------
// Supports: images (jpg/png/gif/bmp/webp/tiff), Office docs (docx/xlsx/pptx/odt/etc), txt, html
async function convertToPdf(filePath, userId) {
  const ext = path.extname(filePath).toLowerCase().replace(".", "");
  const outPath = uniquePath(userId, "converted.pdf");

  const imageExts = ["jpg", "jpeg", "png", "gif", "bmp", "webp", "tiff", "tif", "heic", "svg"];
  const officeExts = ["doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf", "txt", "html", "htm", "csv"];

  if (imageExts.includes(ext)) {
    // Use img2pdf for images (preserves quality)
    await run("img2pdf", [filePath, "-o", outPath]);
  } else if (officeExts.includes(ext)) {
    // Use LibreOffice for Office/text files
    await run("soffice", [
      "--headless",
      "--convert-to", "pdf",
      "--outdir", TEMP_DIR,
      filePath,
    ]);
    const base = path.basename(filePath, path.extname(filePath));
    const expected = path.join(TEMP_DIR, `${base}.pdf`);
    if (!fs.existsSync(expected)) throw new Error("Conversion output not found");
    fs.renameSync(expected, outPath);
  } else {
    throw new Error(`Unsupported file type: .${ext}`);
  }

  return outPath;
}

module.exports = {
  renamePdf,
  getPdfInfo,
  pdfToImages,
  compressPdf,
  extractText,
  mergePdfs,
  splitPdf,
  extractPages,
  deletePages,
  rotatePdf,
  addWatermark,
  toGrayscale,
  toDarkMode,
  addLink,
  removeLinks,
  protectPdf,
  pdfToDoc,
  getPageCount,
  parseRangeStr,
  convertToPdf,
  unlockPdf,
  editMetadata,
  compressPdfLevel,
};
