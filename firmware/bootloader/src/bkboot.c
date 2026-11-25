#include "bkboot.h"

#include <string.h>

#include "mbedtls/sha256.h"
#include "monocypher-ed25519.h"

uint32_t bk_get_u32(const uint8_t *p) {
    return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24;
}

void bk_put_u32(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)v;
    p[1] = (uint8_t)(v >> 8);
    p[2] = (uint8_t)(v >> 16);
    p[3] = (uint8_t)(v >> 24);
}

void bk_sha256(uint8_t digest[BK_DIGEST_SIZE], const void *data, size_t len) {
    mbedtls_sha256_ret(data, len, digest, 0);
}

static uint32_t crc32(const uint8_t *data, size_t len) {
    uint32_t crc = UINT32_MAX;
    while (len--) {
        crc ^= *data++;
        for (unsigned i = 0; i < 8; ++i) {
            crc = (crc >> 1) ^ (0xedb88320u & (0u - (crc & 1u)));
        }
    }
    return ~crc;
}

static bool erased(const uint8_t *data, size_t len) {
    while (len--) {
        if (*data++ != 0xff) return false;
    }
    return true;
}

enum { STATE_CRC = 84, STATE_BYTES = 88 };
_Static_assert(2 * STATE_BYTES <= BK_PAGE_SIZE, "journal record fits in a flash page");

static void state_load(struct bkboot *boot) {
    for (uint32_t off = BK_STATE_A; off < BK_APP_OFFSET; off += BK_PAGE_SIZE) {
        const uint8_t *p = boot->flash.mapped + off;
        uint32_t seq = bk_get_u32(p + 4);
        if (seq <= boot->state.seq || memcmp(p, "BKST", 4) ||
            memcmp(p + 8, boot->board_hash, BK_DIGEST_SIZE)) continue;

        // With NOR's one-way bit transitions, incomplete writes/erases cannot pass this test.
        size_t i = 0;
        while (i < STATE_BYTES && (p[i] ^ p[STATE_BYTES + i]) == 0xff) ++i;
        if (i != STATE_BYTES || bk_get_u32(p + STATE_CRC) != crc32(p, STATE_CRC)) continue;

        boot->state.seq = seq;
        boot->state.floor = bk_get_u32(p + 40);
        boot->state.pending_version = bk_get_u32(p + 44);
        memcpy(boot->state.pending_digest, p + 48, BK_DIGEST_SIZE);
        boot->state.install_count = bk_get_u32(p + 80);
        boot->state.page = off;
    }
}

static enum bk_status state_append(struct bkboot *boot, uint32_t floor,
                                   const uint8_t *pending_digest) {
    if (boot->state.seq == UINT32_MAX) return BK_STATE_FULL;
    uint32_t sector = boot->state.page & ~(BK_SECTOR_SIZE - 1u);
    uint32_t off = boot->state.seq ? boot->state.page + BK_PAGE_SIZE : BK_STATE_A;
    while (off < sector + BK_SECTOR_SIZE &&
           !erased(boot->flash.mapped + off, BK_PAGE_SIZE)) off += BK_PAGE_SIZE;
    if (off == sector + BK_SECTOR_SIZE) {
        off = sector == BK_STATE_A ? BK_STATE_B : BK_STATE_A;
        boot->flash.erase_sector(off);
        if (!erased(boot->flash.mapped + off, BK_SECTOR_SIZE)) return BK_FLASH_ERROR;
    }

    uint8_t page[BK_PAGE_SIZE];
    memset(page, 0xff, sizeof page);
    memcpy(page, "BKST", 4);
    bk_put_u32(page + 4, boot->state.seq + 1u);
    memcpy(page + 8, boot->board_hash, BK_DIGEST_SIZE);
    bk_put_u32(page + 40, floor);
    bk_put_u32(page + 44, pending_digest ? floor : 0);
    if (pending_digest) memcpy(page + 48, pending_digest, BK_DIGEST_SIZE);
    else memset(page + 48, 0, BK_DIGEST_SIZE);
    bk_put_u32(page + 80, boot->state.install_count + (pending_digest == NULL));
    bk_put_u32(page + STATE_CRC, crc32(page, STATE_CRC));
    for (size_t i = 0; i < STATE_BYTES; ++i) page[STATE_BYTES + i] = (uint8_t)~page[i];

    boot->flash.program_page(off, page);
    if (memcmp(boot->flash.mapped + off, page, sizeof page)) return BK_FLASH_ERROR;
    boot->state.seq++;
    boot->state.floor = floor;
    boot->state.pending_version = pending_digest ? floor : 0;
    memcpy(boot->state.pending_digest, page + 48, BK_DIGEST_SIZE);
    boot->state.install_count = bk_get_u32(page + 80);
    boot->state.page = off;
    return BK_OK;
}

void bk_init(struct bkboot *boot, struct bk_flash flash, const char *board,
             uint8_t half, const uint8_t public_key[32]) {
    boot->flash = flash;
    boot->board = board;
    boot->public_key = public_key;
    boot->half = half;
    boot->board_len = (uint8_t)strlen(board);
    bk_sha256(boot->board_hash, board, boot->board_len);
    bk_sha256(boot->key_hash, public_key, 32);
    boot->state = (struct bk_state){.page = BK_STATE_A};
    boot->header_received = 0;
    boot->image_received = 0;
    boot->installed_version = 0;
    boot->app_valid = false;
    state_load(boot);
}

static bool board_char(uint8_t c) {
    return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
           (c >= '0' && c <= '9') || c == '.' || c == '_' || c == ':' || c == '/' || c == '-';
}

static enum bk_status verify_header(const struct bkboot *boot, const uint8_t *h,
                                    uint32_t *version, uint32_t *size) {
    const uint8_t half = h[BK_MANIFEST_HALF_OFFSET], board_len = h[BK_MANIFEST_BOARD_LENGTH_OFFSET];
    const uint8_t *board = h + BK_MANIFEST_BOARD_OFFSET;
    *version = bk_get_u32(h + BK_MANIFEST_VERSION_OFFSET);
    *size = bk_get_u32(h + BK_MANIFEST_IMAGE_SIZE_OFFSET);
    if (memcmp(h, BK_MANIFEST_MAGIC, BK_MANIFEST_FORMAT_OFFSET) ||
        h[BK_MANIFEST_FORMAT_OFFSET] != BK_MANIFEST_FORMAT || half > 2 || !board_len || board_len > BK_BOARD_MAX ||
        h[BK_MANIFEST_RESERVED_OFFSET] || !*version || *size < BK_MIN_IMAGE || *size > BK_MAX_IMAGE ||
        bk_get_u32(h + BK_MANIFEST_LOAD_ADDRESS_OFFSET) != BK_APP_ADDRESS) return BK_BAD_MANIFEST;
    for (unsigned i = 0; i < BK_BOARD_MAX; ++i) {
        if (i < board_len ? !board_char(board[i]) : board[i] != 0) return BK_BAD_MANIFEST;
    }
    if (board_len != boot->board_len || memcmp(board, boot->board, board_len) ||
        (half && half != boot->half)) return BK_WRONG_BOARD;
    if (*version < boot->state.floor) return BK_ROLLBACK;
    if (crypto_ed25519_check(h + BK_MANIFEST_SIZE, boot->public_key, h, BK_MANIFEST_SIZE)) {
        return BK_BAD_SIGNATURE;
    }
    return BK_OK;
}

static enum bk_status verify_image(const uint8_t *h, const uint8_t *data, uint32_t size) {
    uint8_t digest[BK_DIGEST_SIZE];
    bk_sha256(digest, data, size);
    if (memcmp(digest, h + BK_MANIFEST_DIGEST_OFFSET, sizeof digest)) return BK_BAD_DIGEST;

    uint32_t sp = bk_get_u32(data), reset = bk_get_u32(data + 4);
    uint32_t pc = reset & ~1u;
    if (sp <= 0x20000000u || sp > 0x20042000u || (sp & 7u) || !(reset & 1u) ||
        pc < BK_APP_ADDRESS + 8u || pc > BK_APP_ADDRESS + size - 2u) return BK_BAD_IMAGE;
    return BK_OK;
}

bool bk_verify_installed(struct bkboot *boot) {
    const uint8_t *h = boot->flash.mapped + BK_HEADER_OFFSET;
    const uint8_t *data = boot->flash.mapped + BK_APP_OFFSET;
    uint32_t version, size;
    boot->app_valid = false;
    boot->installed_version = 0;
    if (verify_header(boot, h, &version, &size) != BK_OK) return false;
    if (boot->state.pending_version &&
        (version != boot->state.pending_version ||
         memcmp(h + BK_MANIFEST_DIGEST_OFFSET, boot->state.pending_digest, BK_DIGEST_SIZE))) return false;
    if (verify_image(h, data, size) != BK_OK) return false;

    // A combined BOOTSEL UF2 has no journal record. Seal its floor before running it.
    if (version > boot->state.floor && state_append(boot, version, NULL) != BK_OK) return false;
    if (boot->state.pending_version) {
        // Failure to clear pending cannot lower the durable floor or make this app unsafe.
        state_append(boot, version, NULL);
    }
    boot->app_valid = true;
    boot->installed_version = version;
    return true;
}

static enum bk_status install(struct bkboot *boot) {
    enum bk_status status = verify_image(boot->header, boot->image, boot->image_size);
    if (status != BK_OK) return status;
    if (boot->state.seq >= UINT32_MAX - 1u) return BK_STATE_FULL;

    status = state_append(boot, boot->version, boot->header + 20);
    if (status != BK_OK) return status;
    boot->app_valid = false;
    boot->installed_version = 0;
    boot->flash.erase_sector(BK_HEADER_OFFSET);
    if (!erased(boot->flash.mapped + BK_HEADER_OFFSET, BK_SECTOR_SIZE)) return BK_FLASH_ERROR;
    const uint32_t end = BK_APP_OFFSET + boot->image_size;
    for (uint32_t off = BK_APP_OFFSET; off < end; off += BK_SECTOR_SIZE) {
        boot->flash.erase_sector(off);
        if (!erased(boot->flash.mapped + off, BK_SECTOR_SIZE)) return BK_FLASH_ERROR;
    }

    uint8_t page[BK_PAGE_SIZE];
    for (uint32_t off = BK_APP_OFFSET; off < end; off += BK_PAGE_SIZE) {
        size_t len = end - off;
        const uint8_t *data = boot->image + (off - BK_APP_OFFSET);
        if (len < BK_PAGE_SIZE) {
            memset(page, 0xff, sizeof page);
            memcpy(page, data, len);
            data = page;
        }
        boot->flash.program_page(off, data);
    }
    if (verify_image(boot->header, boot->flash.mapped + BK_APP_OFFSET, boot->image_size) != BK_OK) {
        return BK_FLASH_ERROR;
    }

    memset(page, 0xff, sizeof page);
    memcpy(page, boot->header, BK_HEADER_SIZE);
    boot->flash.program_page(BK_HEADER_OFFSET, page);
    if (memcmp(boot->flash.mapped + BK_HEADER_OFFSET, page, sizeof page)) return BK_FLASH_ERROR;
    boot->app_valid = true;
    boot->installed_version = boot->version;
    return state_append(boot, boot->version, NULL);
}

enum bk_status bk_install_staged(struct bkboot *boot) {
    // Copy to RAM first: the checks and the install then use bytes that can no longer change.
    const uint8_t *staged = boot->flash.mapped + BK_STAGING_OFFSET;
    memcpy(boot->header, staged, BK_HEADER_SIZE);
    enum bk_status status = verify_header(boot, boot->header, &boot->version, &boot->image_size);
    if (status != BK_OK) return status;
    if (boot->app_valid && boot->version == boot->installed_version &&
        !memcmp(boot->header + BK_MANIFEST_DIGEST_OFFSET,
                boot->flash.mapped + BK_HEADER_OFFSET + BK_MANIFEST_DIGEST_OFFSET, BK_DIGEST_SIZE)) {
        return BK_OK; // already installed: a repeated request must not rewrite flash
    }
    memcpy(boot->image, staged + BK_HEADER_SIZE, boot->image_size);
    return install(boot);
}

static enum bk_status info(const struct bkboot *boot, uint8_t page, uint8_t *r) {
    if (page == BK_INFO_SUMMARY) {
        r[BK_INFO_PROTOCOL_OFFSET] = BK_PROTOCOL_VERSION;
        r[BK_INFO_HALF_OFFSET] = boot->half;
        r[BK_INFO_VALID_OFFSET] = boot->app_valid;
        bk_put_u32(r + BK_INFO_VERSION_OFFSET, boot->installed_version);
        bk_put_u32(r + BK_INFO_FLOOR_OFFSET, boot->state.floor);
        bk_put_u32(r + BK_INFO_MAX_IMAGE_OFFSET, BK_MAX_IMAGE);
        memcpy(r + BK_INFO_DIGEST_OFFSET, boot->key_hash, BK_DIGEST_SIZE);
        r[BK_INFO_BOARD_LENGTH_OFFSET] = boot->board_len;
    } else if (page == BK_INFO_BOARD) {
        memcpy(r + BK_INFO_BOARD_OFFSET, boot->board, boot->board_len);
    } else {
        return BK_BAD_ARGUMENT;
    }
    return BK_OK;
}

static enum bk_status update(struct bkboot *boot, const uint8_t *r) {
    const uint32_t off = bk_get_u32(r + BK_CHUNK_OFFSET_OFFSET), len = r[BK_CHUNK_LENGTH_OFFSET];
    switch (r[BK_OPCODE_OFFSET]) {
    case BK_BEGIN:
        if (!off) boot->header_received = boot->image_received = 0;
        if (!len || len > BK_CHUNK_SIZE || len > BK_HEADER_SIZE - boot->header_received) {
            return BK_BAD_ARGUMENT;
        }
        if (off != boot->header_received) return BK_BAD_SEQUENCE;
        memcpy(boot->header + off, r + BK_CHUNK_DATA_OFFSET, len);
        boot->header_received += len;
        if (boot->header_received == BK_HEADER_SIZE) {
            enum bk_status status = verify_header(boot, boot->header, &boot->version, &boot->image_size);
            if (status != BK_OK) boot->header_received = 0;
            return status;
        }
        return BK_OK;
    case BK_DATA:
        if (boot->header_received != BK_HEADER_SIZE || off != boot->image_received) {
            return BK_BAD_SEQUENCE;
        }
        if (!len || len > BK_CHUNK_SIZE || len > boot->image_size - boot->image_received) {
            return BK_BAD_ARGUMENT;
        }
        memcpy(boot->image + off, r + BK_CHUNK_DATA_OFFSET, len);
        boot->image_received += len;
        return BK_OK;
    case BK_FINISH:
        if (boot->header_received != BK_HEADER_SIZE || boot->image_received != boot->image_size) {
            return BK_BAD_SEQUENCE;
        }
        boot->header_received = 0;
        return install(boot);
    case BK_REBOOT:
        return BK_OK;
    default:
        return BK_BAD_COMMAND;
    }
}

void bk_report(struct bkboot *boot, const uint8_t req[BK_REPORT_SIZE], uint8_t reply[BK_REPORT_SIZE]) {
    memset(reply, 0, BK_REPORT_SIZE);
    reply[BK_OPCODE_OFFSET] = req[BK_OPCODE_OFFSET];
    reply[BK_TAG_OFFSET] = req[BK_TAG_OFFSET];
    reply[BK_STATUS_OFFSET] = req[BK_OPCODE_OFFSET] == BK_INFO ?
        info(boot, req[BK_INFO_PAGE_OFFSET], reply) : update(boot, req);
}
