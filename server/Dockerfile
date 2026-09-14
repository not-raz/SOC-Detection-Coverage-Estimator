# API image. Build context is the repository root, because the container needs
# both server/ and the reference data under data/.
FROM node:24-alpine

# Reference data lives beside the server directory so that config.js, which
# resolves the repo root two levels up from src/, finds it at /app/data.
WORKDIR /app/server

COPY server/package.json server/package-lock.json ./

# --omit=optional skips the two opt-in extras and their native payloads: the
# semantic pass (@huggingface/transformers, ~210MB of ONNX runtime) and OCR
# (tesseract.js + @napi-rs/canvas). Both are off by default. To use either,
# build without this flag; the app reports the missing dependency clearly
# rather than failing obscurely if you forget.
RUN npm ci --omit=dev --omit=optional && npm cache clean --force

COPY server/src ./src
COPY server/scripts ./scripts
COPY data /app/data

ENV NODE_ENV=production
EXPOSE 8080

# Seed is idempotent, so running it on every start keeps a fresh volume usable
# and an existing one untouched.
CMD ["sh", "-c", "node src/db/seed.js && node src/index.js"]
