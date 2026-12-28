FROM node:20-slim AS frontend-builder

WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npx next build

FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    RV32I_GUI_HOST=0.0.0.0

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        binutils-riscv64-unknown-elf \
        gcc-riscv64-unknown-elf \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 simulator

WORKDIR /app
COPY --chown=simulator:simulator . .
COPY --from=frontend-builder --chown=simulator:simulator /app/frontend/out /app/gui/static
RUN python -m pip install --no-cache-dir .

USER simulator

EXPOSE 8080

CMD ["rv32i-gui"]
