# Node.js base image
FROM node:20-slim

# Install system tools required by our PDF processing features:
# - qpdf: compress, rotate, protect, extract/delete pages, split
# - pdftk: merge
# - poppler-utils: pdftoppm (to-images), pdftotext (extract text), pdfinfo
# - imagemagick: grayscale, dark mode (image manipulation)
# - img2pdf: rebuilding PDFs from processed images
# - libreoffice: PDF -> DOCX conversion
RUN apt-get update && apt-get install -y --no-install-recommends \
    qpdf \
    pdftk \
    poppler-utils \
    imagemagick \
    img2pdf \
    libreoffice \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY . .

# Render sets PORT automatically; default to 3000 for local/manual runs.
ENV PORT=3000
EXPOSE 3000

CMD ["node", "index.js"]
