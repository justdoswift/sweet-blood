/* Where the words of a text written without spaces start and end. Byte offsets, two per word. */
#include <stddef.h>
#include <stdint.h>

#ifdef __APPLE__
#include <stdlib.h>

/* The system's ICU, whose headers the SDK does not ship. Its word dictionaries are the ones upstream uses. */
typedef struct UBreakIterator UBreakIterator;
UBreakIterator *ubrk_open(int type, const char *locale, const uint16_t *text, int32_t len, int *status);
int32_t ubrk_first(UBreakIterator *);
int32_t ubrk_next(UBreakIterator *);
int32_t ubrk_getRuleStatus(UBreakIterator *);
void ubrk_close(UBreakIterator *);

int pi_word_bounds(const uint8_t *text, size_t len, uint32_t *out, size_t cap) {
    /* UTF-16, and the byte offset of each of its units. The text is valid UTF-8. */
    uint16_t *units = malloc((len + 1) * sizeof *units);
    uint32_t *at = malloc((len + 1) * sizeof *at);
    size_t n = 0;
    int32_t count = 0;
    if (units && at) {
        for (size_t i = 0; i < len;) {
            uint8_t first = text[i];
            int size = first < 0x80 ? 1 : first < 0xe0 ? 2 : first < 0xf0 ? 3 : 4;
            uint32_t c = size == 1 ? first : first & (0x7f >> size);
            for (int k = 1; k < size && i + k < len; k++) c = c << 6 | (text[i + k] & 0x3f);
            if (c >= 0x10000) {
                at[count] = i;
                units[count++] = 0xd800 + ((c - 0x10000) >> 10);
                c = 0xdc00 + (c & 0x3ff);
            }
            at[count] = i;
            units[count++] = c;
            i += size;
        }
        at[count] = len;
        int status = 0;
        UBreakIterator *words = ubrk_open(1 /* UBRK_WORD */, "", units, count, &status);
        if (words && status <= 0) {
            int32_t from = ubrk_first(words), to;
            while (n + 2 <= cap && (to = ubrk_next(words)) != -1) {
                /* Below 100: space and punctuation. */
                if (ubrk_getRuleStatus(words) >= 100) { out[n++] = at[from]; out[n++] = at[to]; }
                from = to;
            }
        }
        if (words) ubrk_close(words);
    }
    free(units);
    free(at);
    return (int)n;
}
#else
int pi_word_bounds(const uint8_t *text, size_t len, uint32_t *out, size_t cap) {
    (void)text; (void)len; (void)out; (void)cap;
    return 0;
}
#endif
