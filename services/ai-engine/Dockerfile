FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app/ ./app/
COPY weights/ ./weights/

RUN mkdir -p /app/weights \
    && curl -fSL "https://fgnopuezchatfxjwuxva.supabase.co/storage/v1/object/public/model-weights/dinov2_vits14.onnx" -o /app/weights/dinov2_vits14.onnx \
    && curl -fSL "https://fgnopuezchatfxjwuxva.supabase.co/storage/v1/object/public/model-weights/dinov2_part1.bin" -o /tmp/part1.bin \
    && curl -fSL "https://fgnopuezchatfxjwuxva.supabase.co/storage/v1/object/public/model-weights/dinov2_part2.bin" -o /tmp/part2.bin \
    && cat /tmp/part1.bin /tmp/part2.bin > /app/weights/dinov2_vits14.onnx.data \
    && rm -f /tmp/part1.bin /tmp/part2.bin

EXPOSE 8080

CMD sh -c "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080}"
