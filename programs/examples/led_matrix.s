.section .text
.globl _start

# Virtual MMIO peripherals demo: 8-bit LED bar + 16x16 RGB565 LED matrix.
_start:
    lui  t0, 0x10000
    addi t1, x0, 0xA5
    sw   t1, 0x100(t0)          # MMIO_LED_BAR = 0xA5

    addi t2, t0, 0x200          # t2 = &MMIO_LED_MATRIX[0]
    li   t3, 0x3693             # phosphor-emerald RGB565 pixel
    addi t4, x0, 0              # i = 0
    addi t5, x0, 16             # limit = 16

diag_loop:
    slli t6, t4, 5              # row * 16 * 2 bytes
    slli a0, t4, 1              # col * 2 bytes
    add  a1, t6, a0
    add  a1, t2, a1
    sh   t3, 0(a1)              # matrix[i][i] = emerald
    addi t4, t4, 1
    blt  t4, t5, diag_loop

    ebreak
