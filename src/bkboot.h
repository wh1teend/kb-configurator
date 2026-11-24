#ifndef BKBOOT_H
#define BKBOOT_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define BK_XIP_BASE       0x10000000u
#define BK_STATE_A        0x0000E000u
#define BK_STATE_B        0x0000F000u
#define BK_APP_OFFSET     0x00010000u
#define BK_APP_ADDRESS    (BK_XIP_BASE + BK_APP_OFFSET)
#define BK_MAX_IMAGE      (192u * 1024u)
#define BK_HEADER_OFFSET  (BK_APP_OFFSET + BK_MAX_IMAGE)
#define BK_SECTOR_SIZE    4096u
#define BK_PAGE_SIZE      256u
#define BK_FLASH_USED     (BK_HEADER_OFFSET + BK_SECTOR_SIZE)
#define BK_SCRATCH_MAGIC  0x424B4254u
#define BK_USB_VID        0xA8F8u
#define BK_USB_PID        0xB001u
#define BK_REPORT_SIZE    64u
#define BK_BOARD_MAX      60u
#define BK_MANIFEST_SIZE  112u
#define BK_SIGNATURE_SIZE 64u
#define BK_HEADER_SIZE    (BK_MANIFEST_SIZE + BK_SIGNATURE_SIZE)
#define BK_DIGEST_SIZE    32u

enum bk_command { BK_INFO = 1, BK_BEGIN, BK_DATA, BK_FINISH, BK_REBOOT };
enum bk_status {
    BK_OK, BK_BAD_COMMAND, BK_BAD_ARGUMENT, BK_BAD_SEQUENCE, BK_BAD_MANIFEST,
    BK_BAD_SIGNATURE, BK_WRONG_BOARD, BK_ROLLBACK, BK_BAD_DIGEST, BK_BAD_IMAGE,
    BK_FLASH_ERROR, BK_STATE_FULL,
};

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
void bk_report(struct bkboot *boot, const uint8_t req[BK_REPORT_SIZE],
               uint8_t reply[BK_REPORT_SIZE]);
uint32_t bk_get_u32(const uint8_t *p);
void bk_put_u32(uint8_t *p, uint32_t value);
void bk_sha256(uint8_t digest[BK_DIGEST_SIZE], const void *data, size_t len);

#endif
