"use client";

import type { DecodeField, DecodeState } from "@/lib/types";
import { hex16, hex32 } from "@/lib/api";
import styles from "./Visualizers.module.css";

interface DecodeBitfieldProps {
  decode: DecodeState;
}

/* Muted textbook ink tints for contiguous RISC-V ISA manual bit cells */
const ROLE_FILL: Record<DecodeField["role"], string> = {
  opcode: "var(--accent-soft)",
  register: "var(--cyan-soft)",
  immediate: "var(--yellow-soft)",
  control: "var(--green-soft)",
  invalid: "var(--red-soft)",
  unused: "var(--bg)",
};

export function DecodeBitfield({ decode }: DecodeBitfieldProps) {
  if (decode.state !== "instruction") {
    return (
      <div className={styles.emptyLine} data-testid="decode-empty">
        {(decode.message ?? "Step to inspect instruction").replace(/\.$/, "")}
      </div>
    );
  }

  const totalBits = decode.width_bits ?? 32;
  const width = totalBits === 16 ? 520 : 720;
  const padX = 4;
  const usableW = width - padX * 2;
  const pxPerBit = usableW / totalBits;
  const boxY = 18;
  const boxH = 30;

  let cursorBits = 0;
  const rects = decode.fields.map((field, idx) => {
    const x = padX + cursorBits * pxPerBit;
    const w = field.bits * pxPerBit;
    cursorBits += field.bits;
    const fill = ROLE_FILL[field.role] ?? ROLE_FILL.unused;
    return { field, x, w, fill, idx };
  });

  const rawText =
    decode.compressed && decode.raw !== undefined
      ? hex16(decode.raw)
      : hex32(decode.raw ?? 0);

  return (
    <div className={styles.block} data-testid="decode-panel">
      <div className={styles.metaRow}>
        <strong
          className={`${styles.mnemonic} ${decode.invalid ? styles.mnemonicInvalid : ""}`}
        >
          {decode.mnemonic}
        </strong>
        {decode.assembly && <span className={styles.assembly}>{decode.assembly}</span>}
        <span style={{ color: "var(--fg-dim)" }}>{decode.family}</span>
        <span style={{ marginLeft: "auto", color: "var(--fg-dim)" }}>
          {hex32(decode.pc ?? 0)} · {rawText} ({totalBits}b)
        </span>
      </div>
      {decode.meaning && <div className={styles.effect}>{decode.meaning}</div>}
      {decode.expanded && <div className={styles.detail}>Expands to: {decode.expanded}</div>}
      {decode.detail && <div className={styles.detail}>{decode.detail}</div>}

      <div className={styles.svgWrap} style={{ marginTop: 6 }}>
        <svg
          viewBox={`0 0 ${width} 72`}
          role="img"
          aria-label={`${decode.mnemonic ?? "Instruction"} ${totalBits}-bit encoding`}
          data-testid="decode-bitfield-svg"
          style={{ width: "100%", minWidth: 440, height: "auto", display: "block" }}
        >
          {rects.map(({ field, x, w, fill, idx }) => (
            <g key={idx} data-testid="bitfield-segment" data-role={field.role}>
              <text
                x={x + 3}
                y={12}
                fill="var(--fg-dim)"
                fontFamily="var(--mono-font)"
                fontSize="11"
              >
                {field.msb}
              </text>
              {field.bits > 1 && (
                <text
                  x={x + w - 3}
                  y={12}
                  textAnchor="end"
                  fill="var(--fg-dim)"
                  fontFamily="var(--mono-font)"
                  fontSize="11"
                >
                  {field.lsb}
                </text>
              )}
              <rect
                x={x}
                y={boxY}
                width={w}
                height={boxH}
                rx={0}
                fill={fill}
                stroke="var(--border-strong)"
                strokeWidth={1}
              />
              <text
                x={x + w / 2}
                y={boxY + boxH / 2 + 4}
                textAnchor="middle"
                fill="var(--fg)"
                fontFamily="var(--mono-font)"
                fontSize="11"
                fontWeight="500"
              >
                {field.value}
              </text>
              <text
                x={x + w / 2}
                y={boxY + boxH + 15}
                textAnchor="middle"
                fill="var(--fg-secondary)"
                fontFamily="var(--mono-font)"
                fontSize="11"
              >
                {field.label}
              </text>
            </g>
          ))}
          <rect
            x={padX}
            y={boxY}
            width={usableW}
            height={boxH}
            rx={0}
            fill="none"
            stroke="var(--fg)"
            strokeWidth={1.5}
          />
        </svg>
      </div>
    </div>
  );
}
