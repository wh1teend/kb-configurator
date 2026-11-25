#ifndef BKBOOT_H
#define BKBOOT_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "protocol_generated.h"

struct bk_flash {
    const uint8_t *mapped;
    void (*erase_sector)(uint32_t offset);
    void (*program_page)(uint32_t offset, const uint8_t page[BK_PAGE_SIZE]);
};

struct bk_state {
    uint32_t seq, floor, pending_version, install_count;
    uint8_t pending_digest[BK_DIGEST_SIZE];
    uint32_t page;
};

struct bkboot {
    struct bk_flash flash;
    const char *board;
    const uint8_t *public_key;
    uint8_t half, board_len;
    uint8_t board_hash[BK_DIGEST_SIZE], key_hash[BK_DIGEST_SIZE];
    struct bk_state state;
    uint32_t installed_version, image_size, version;
    uint32_t header_received, image_received;
    bool app_valid;
    uint8_t header[BK_HEADER_SIZE];
    _Alignas(4) uint8_t image[BK_MAX_IMAGE];
};

void bk_init(struct bkboot *boot, struct bk_flash flash, const char *board,
             uint8_t half, const uint8_t public_key[32]);
bool bk_verify_installed(struct bkboot *boot);
// Install the package the app staged at BK_STAGING_OFFSET, with the same checks as a USB update.
enum bk_status bk_install_staged(struct bkboot *boot);
void bk_report(struct bkboot *boot, const uint8_t req[BK_REPORT_SIZE],
               uint8_t reply[BK_REPORT_SIZE]);
uint32_t bk_get_u32(const uint8_t *p);
void bk_put_u32(uint8_t *p, uint32_t value);
void bk_sha256(uint8_t digest[BK_DIGEST_SIZE], const void *data, size_t len);

#endif
