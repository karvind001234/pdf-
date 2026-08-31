const { Markup } = require("telegraf");

// Master list of all PDF tools (label + emoji + callback id)
const ACTIONS = [
  { id: "protect", label: "🔒 Protect Your PDF" },
  { id: "unlock", label: "🔓 Unlock PDF" },
  { id: "compress", label: "✂️ Compress" },
  { id: "extract_text", label: "📝 Extract Text" },
  { id: "merge", label: "🧩 Merge" },
  { id: "split", label: "🔪 Split" },
  { id: "rotate", label: "🔄 Rotate" },
  { id: "to_images", label: "🖼️ To Images" },
  { id: "watermark", label: "💧 Watermark" },
  { id: "rename", label: "📛 Rename" },
  { id: "extract_pages", label: "📄 Extract Pages" },
  { id: "delete_pages", label: "🗑 Delete Pages" },
  { id: "grayscale", label: "🖤 Grayscale" },
  { id: "dark_mode", label: "🌙 Dark Mode" },
  { id: "add_link", label: "🔗 Add Link" },
  { id: "remove_link", label: "🚫 Remove Link" },
  { id: "pdf_to_doc", label: "🦋 PDF → DOC" },
  { id: "metadata", label: "✏️ Edit Metadata" },
  { id: "info", label: "ℹ️ Info" },
];

// Fixed keyboard layout: first button full-width, rest in pairs of 2
function buildActionKeyboard() {
  const byId = (id) => {
    const a = ACTIONS.find((x) => x.id === id);
    return Markup.button.callback(a.label, `action:${a.id}`);
  };

  const rows = [
    [byId("protect"), byId("unlock")],
    [byId("compress"), byId("extract_text")],
    [byId("merge"), byId("split")],
    [byId("rotate"), byId("to_images")],
    [byId("watermark"), byId("rename")],
    [byId("extract_pages"), byId("delete_pages")],
    [byId("grayscale"), byId("dark_mode")],
    [byId("add_link"), byId("remove_link")],
    [byId("pdf_to_doc"), byId("metadata")],
    [byId("info")],
  ];

  return Markup.inlineKeyboard(rows);
}

module.exports = { ACTIONS, buildActionKeyboard };
