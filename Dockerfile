# Free $0 Cloud Docker image (ready for Hugging Face Spaces, Koyeb, Render, etc.)
FROM node:22-bookworm-slim

# Install Python 3 + FFmpeg + Telugu/Devanagari Noto fonts for cloud rendering
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    ffmpeg \
    fonts-noto-core \
    fonts-noto-extra \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --legacy-peer-deps || npm install --legacy-peer-deps

COPY . .

# Build frontend React bundle once at image build time
RUN npm run build

# Ensure /app/data is writable for non-root UID 1000 containers (Hugging Face Spaces)
RUN mkdir -p /app/data && chmod -R 777 /app/data

ENV NODE_ENV=production
ENV PORT=7860
ENV PYTHON_BIN=python3

EXPOSE 7860

CMD ["./node_modules/.bin/tsx", "server.ts"]
