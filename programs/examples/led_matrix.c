/* Virtual MMIO peripherals demo: 8-bit LED bar + 16x16 RGB565 LED matrix. */

#define MMIO_LED_BAR     (*(volatile unsigned int *)0x10000100u)
#define MMIO_SWITCHES    (*(volatile unsigned int *)0x10000104u)
#define MMIO_LED_MATRIX  ((volatile unsigned short *)0x10000200u)

void _start(void) {
    unsigned int sw = MMIO_SWITCHES & 0xFFu;
    MMIO_LED_BAR = sw ? sw : 0xA5u;

    for (unsigned int i = 0; i < 16u; i++) {
        unsigned short emerald = (unsigned short)((6u << 11) | ((24u + i * 2u) << 5) | 19u);
        unsigned short cyan = (unsigned short)((8u << 11) | (42u << 5) | (14u + i));
        MMIO_LED_MATRIX[i * 16u + i] = emerald;
        MMIO_LED_MATRIX[i * 16u + (15u - i)] = cyan;
    }

    __builtin_trap();
}
