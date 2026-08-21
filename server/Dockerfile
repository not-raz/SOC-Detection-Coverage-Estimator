# API image. Build context is the repository root, because the container needs
# both server/ and the reference data under data/.
FROM node:24-alpine

# Reference data lives beside the server directory so that config.js, which
# resolves the repo root two levels up from src/, finds it at /app/data.
WORKDIR /app/server

COPY server/package.json server/package-lock.json ./

# --omit=optional skips @huggingface/transformers and its ~210MB ONNX runtime.
# The semantic pass is off by default; set EMBEDDINGS_PROVIDER=local and build
# without this flag if you want it.
RUN npm ci --omit=dev --omit=optional && npm cache clean --force

COPY server/src ./src
COPY server/scripts ./scripts
COPY data /app/data

ENV NODE_ENV=production
EXPOSE 8080

# Seed is idempotent, so running it on every start keeps a fresh volume usable
# and an existing one untouched.
CMD ["sh", "-c", "node src/db/seed.js && node src/index.js"]
