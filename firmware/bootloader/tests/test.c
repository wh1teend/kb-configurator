#include <assert.h>
#include <setjmp.h>
#include <stdio.h>
#include <string.h>

#include "bkboot.h"
#include "monocypher.h"
#include "monocypher-ed25519.h"

#define IMAGE_SIZE (BK_SECTOR_SIZE + 13u)
#define BOARD "bastardkb/charybdis/3x6/splinktegrated_rev1:ec11"

static uint8_t pub[32], secret[64];
static uint8_t flash[BK_STAGING_OFFSET + BK_STAGING_SIZE], snapshot[sizeof flash];
static struct bkboot boot;
static jmp_buf reset_env;
static unsigned operation, reset_at, reset_part;
static unsigned pending_op, header_op, erase_a_op;
static uint32_t corrupt_page = UINT32_MAX;

static size_t write_length(size_t len) {
    ++operation;
    if (operation != reset_at) return len;
    if (reset_part == 0) longjmp(reset_env, 1);
    return reset_part == 1 ? len / 2 : len;
}

static void erase_sector(uint32_t off) {
    assert(off >= BK_STATE_A && off + BK_SECTOR_SIZE <= BK_FLASH_USED && off % BK_SECTOR_SIZE == 0);
    if (off == BK_STATE_A) erase_a_op = operation + 1;
    memset(flash + off, 0xff, write_length(BK_SECTOR_SIZE));
    if (reset_at == operation) longjmp(reset_env, 1);
}

static void program_page(uint32_t off, const uint8_t page[BK_PAGE_SIZE]) {
    assert(off >= BK_STATE_A && off + BK_PAGE_SIZE <= BK_FLASH_USED && off % BK_PAGE_SIZE == 0);
    if (off == BK_HEADER_OFFSET) header_op = operation + 1;
    if (off < BK_APP_OFFSET && bk_get_u32(page + 44)) pending_op = operation + 1;
    size_t limit = write_length(BK_PAGE_SIZE);
    for (size_t i = 0; i < limit; ++i) {
        assert((flash[off+i] & page[i]) == page[i]);
        flash[off+i] &= page[i];
    }
    if (off == corrupt_page) flash[off] &= 0x7f;
    if (reset_at == operation) longjmp(reset_env, 1);
}

static void mount(uint8_t half) {
    bk_init(&boot, (struct bk_flash){flash, erase_sector, program_page}, BOARD, half, pub);
}

static void fresh(void) {
    memset(flash, 0xff, sizeof flash);
    memset(flash, 0xa5, BK_STATE_A);
    memset(flash + BK_FLASH_USED, 0x5a, sizeof flash - BK_FLASH_USED);
    operation = reset_at = 0;
    pending_op = header_op = erase_a_op = 0;
    mount(0);
}

struct package {
    uint8_t h[BK_HEADER_SIZE];
    uint8_t image[IMAGE_SIZE];
};

static void sign_header(struct package *p) {
    crypto_ed25519_sign(p->h + BK_MANIFEST_SIZE, secret, p->h, BK_MANIFEST_SIZE);
}

static void make_package(struct package *p, uint32_t version, const char *board, uint8_t half) {
    memset(p->h, 0, sizeof p->h);
    memset(p->image, 0xa0 + (int)version, sizeof p->image);
    bk_put_u32(p->image, 0x20042000u);
    bk_put_u32(p->image + 4, BK_APP_ADDRESS + 9u);
    memcpy(p->h, "BKFW", 4);
    p->h[4] = 1;
    p->h[5] = half;
    p->h[6] = (uint8_t)strlen(board);
    bk_put_u32(p->h + 8, version);
    bk_put_u32(p->h + 12, sizeof p->image);
    bk_put_u32(p->h + 16, BK_APP_ADDRESS);
    bk_sha256(p->h + 20, p->image, sizeof p->image);
    memcpy(p->h + 52, board, strlen(board));
    sign_header(p);
}

static uint8_t reply[BK_REPORT_SIZE];

static enum bk_status command(uint8_t op, uint32_t offset, const uint8_t *data, uint8_t length) {
    uint8_t request[BK_REPORT_SIZE] = {op, 0x83};
    assert(!data || length <= sizeof request - 7);
    bk_put_u32(request + 2, offset);
    request[6] = length;
    if (data) memcpy(request + 7, data, length);
    memset(reply, 0xf2, sizeof reply);
    bk_report(&boot, request, reply);
    assert(reply[0] == op && reply[1] == 0x83);
    if (op != BK_INFO || reply[2]) {
        for (size_t i = 3; i < sizeof reply; ++i) assert(reply[i] == 0);
    }
    return reply[2];
}

static enum bk_status chunks(uint8_t op, const uint8_t *data, uint32_t len) {
    for (uint32_t off = 0; off < len;) {
        uint8_t chunk = len - off < 57 ? (uint8_t)(len - off) : 57;
        enum bk_status s = command(op, off, data + off, chunk);
        if (s != BK_OK) return s;
        off += chunk;
    }
    return BK_OK;
}

static enum bk_status install(const struct package *p) {
    enum bk_status status = chunks(BK_BEGIN, p->h, sizeof p->h);
    if (status != BK_OK) return status;
    status = chunks(BK_DATA, p->image, sizeof p->image);
    return status == BK_OK ? command(BK_FINISH, 0, NULL, 0) : status;
}

static void provision(const struct package *p) {
    memcpy(flash + BK_APP_OFFSET, p->image, sizeof p->image);
    memcpy(flash + BK_HEADER_OFFSET, p->h, sizeof p->h);
}

static void assert_info(bool valid, uint32_t installed, uint32_t floor) {
    uint8_t fingerprint[32];
    bk_sha256(fingerprint, pub, sizeof pub);
    assert(command(BK_INFO, 0, NULL, 0) == BK_OK);
    assert(reply[3] == 1 && reply[4] == 0 && reply[5] == valid);
    assert(bk_get_u32(reply + 6) == installed && bk_get_u32(reply + 10) == floor);
    assert(bk_get_u32(reply + 14) == BK_MAX_IMAGE);
    assert(!memcmp(reply + 18, fingerprint, sizeof fingerprint));
    assert(reply[50] == strlen(BOARD));
    for (size_t i = 51; i < sizeof reply; ++i) assert(reply[i] == 0);
    assert(command(BK_INFO, 1, NULL, 0) == BK_OK);
    assert(!memcmp(reply + 3, BOARD, strlen(BOARD)));
    for (size_t i = 3 + strlen(BOARD); i < sizeof reply; ++i) assert(reply[i] == 0);
}

static void protocol(void) {
    struct package p;
    fresh();
    assert(!bk_verify_installed(&boot));
    assert_info(false, 0, 0);
    assert(command(BK_INFO, 2, NULL, 0) == BK_BAD_ARGUMENT);
    assert(command(0xdd, 0, NULL, 0) == BK_BAD_COMMAND);
    assert(command(BK_REBOOT, 0, NULL, 0) == BK_OK);
    make_package(&p, 1, BOARD, 0);
    assert(command(BK_DATA, 0, p.image, 1) == BK_BAD_SEQUENCE);
    assert(command(BK_BEGIN, 1, p.h, 1) == BK_BAD_SEQUENCE);
    assert(command(BK_BEGIN, 0, NULL, 0) == BK_BAD_ARGUMENT);
    assert(command(BK_BEGIN, 0, NULL, 58) == BK_BAD_ARGUMENT);
    assert(command(BK_BEGIN, 0, p.h, 57) == BK_OK);
    assert(command(BK_BEGIN, 58, p.h + 58, 10) == BK_BAD_SEQUENCE);
    assert(command(BK_FINISH, 0, NULL, 0) == BK_BAD_SEQUENCE);
    assert(chunks(BK_BEGIN, p.h, sizeof p.h) == BK_OK);
    assert(command(BK_DATA, 1, p.image, 1) == BK_BAD_SEQUENCE);
    assert(command(BK_DATA, 0, NULL, 0) == BK_BAD_ARGUMENT);
    assert(command(BK_DATA, 0, NULL, 58) == BK_BAD_ARGUMENT);
    assert(command(BK_DATA, 0, p.image, 1) == BK_OK);
    assert(command(BK_DATA, 0, p.image, 1) == BK_BAD_SEQUENCE);
    assert(command(BK_FINISH, 0, NULL, 0) == BK_BAD_SEQUENCE);
    assert(operation == 0);
    corrupt_page = BK_APP_OFFSET + BK_PAGE_SIZE;
    assert(install(&p) == BK_FLASH_ERROR);
    mount(0);
    assert(!bk_verify_installed(&boot));
    assert_info(false, 0, 1);
    corrupt_page = UINT32_MAX;
    assert(install(&p) == BK_OK);
    assert_info(true, 1, 1);
    assert(boot.state.install_count == 1 && !boot.state.pending_version);
    assert(!memcmp(flash + BK_APP_OFFSET, p.image, sizeof p.image));
    assert(flash[BK_APP_OFFSET + sizeof p.image] == 0xff);
    assert(!memcmp(flash + BK_HEADER_OFFSET, p.h, sizeof p.h));
    mount(0);
    assert(bk_verify_installed(&boot));
    assert_info(true, 1, 1);
    flash[BK_APP_OFFSET + 128] ^= 1;
    assert(!bk_verify_installed(&boot));
    assert_info(false, 0, 1);
}

static void invalid_packages(void) {
    struct package p;
    fresh();
    make_package(&p, 2, BOARD, 0);
    provision(&p);
    assert(bk_verify_installed(&boot));
    unsigned before = operation;

    make_package(&p, 1, BOARD, 0);
    assert(install(&p) == BK_ROLLBACK);
    make_package(&p, 2, "other/keyboard", 0);
    assert(install(&p) == BK_WRONG_BOARD);
    make_package(&p, 2, BOARD, 1);
    assert(install(&p) == BK_WRONG_BOARD);
    mount(1);
    assert(chunks(BK_BEGIN, p.h, sizeof p.h) == BK_OK);
    assert(operation == before);
    mount(0);

    make_package(&p, 2, BOARD, 0);
    p.h[BK_HEADER_SIZE - 1] ^= 1;
    assert(install(&p) == BK_BAD_SIGNATURE);
    make_package(&p, 2, BOARD, 0);
    p.image[8] ^= 1;
    assert(install(&p) == BK_BAD_DIGEST);
    make_package(&p, 2, BOARD, 0);
    bk_put_u32(p.image + 4, BK_APP_ADDRESS + BK_MAX_IMAGE + 1);
    bk_sha256(p.h + 20, p.image, sizeof p.image);
    sign_header(&p);
    assert(install(&p) == BK_BAD_IMAGE);

    make_package(&p, 2, BOARD, 0);
    p.h[6] = BK_BOARD_MAX + 1;
    assert(install(&p) == BK_BAD_MANIFEST);
    make_package(&p, 2, BOARD, 0);
    p.h[52] = ' ';
    assert(install(&p) == BK_BAD_MANIFEST);
    make_package(&p, 2, BOARD, 0);
    p.h[BK_MANIFEST_SIZE - 1] = 'x';
    assert(install(&p) == BK_BAD_MANIFEST);
    make_package(&p, 2, BOARD, 0);
    bk_put_u32(p.h + 12, BK_MAX_IMAGE + 1);
    assert(install(&p) == BK_BAD_MANIFEST);
    make_package(&p, 2, BOARD, 0);
    bk_put_u32(p.h + 16, BK_XIP_BASE);
    assert(install(&p) == BK_BAD_MANIFEST);
    make_package(&p, 0, BOARD, 0);
    assert(install(&p) == BK_BAD_MANIFEST);
    assert(operation == before);
    assert(bk_verify_installed(&boot));
}

static void stage(const struct package *p) {
    memcpy(flash + BK_STAGING_OFFSET, p->h, sizeof p->h);
    memcpy(flash + BK_STAGING_OFFSET + BK_HEADER_SIZE, p->image, sizeof p->image);
}

static void staged(void) {
    struct package old, next, p;
    fresh();
    make_package(&old, 2, BOARD, 0);
    provision(&old);
    assert(bk_verify_installed(&boot));
    const unsigned before = operation;

    // Every rejection happens before the first flash write; the fakes also reject writes to staging.
    assert(bk_install_staged(&boot) == BK_BAD_MANIFEST);
    make_package(&p, 1, BOARD, 0);
    stage(&p);
    assert(bk_install_staged(&boot) == BK_ROLLBACK);
    make_package(&p, 3, "other/keyboard", 0);
    stage(&p);
    assert(bk_install_staged(&boot) == BK_WRONG_BOARD);
    make_package(&p, 3, BOARD, 0);
    p.h[BK_HEADER_SIZE - 1] ^= 1;
    stage(&p);
    assert(bk_install_staged(&boot) == BK_BAD_SIGNATURE);
    make_package(&p, 3, BOARD, 0);
    stage(&p);
    flash[BK_STAGING_OFFSET + BK_HEADER_SIZE + 8] ^= 1;
    assert(bk_install_staged(&boot) == BK_BAD_DIGEST);
    stage(&old);
    assert(bk_install_staged(&boot) == BK_OK);
    assert(operation == before && boot.installed_version == 2);

    make_package(&next, 3, BOARD, 0);
    stage(&next);
    assert(bk_install_staged(&boot) == BK_OK);
    assert(!memcmp(flash + BK_APP_OFFSET, next.image, sizeof next.image));
    assert(!memcmp(flash + BK_HEADER_OFFSET, next.h, sizeof next.h));
    mount(0);
    assert(bk_verify_installed(&boot));
    assert_info(true, 3, 3);
    assert(!memcmp(flash + BK_STAGING_OFFSET, next.h, sizeof next.h));
}

static void try_cut(const struct package *next) {
    if (setjmp(reset_env) == 0) {
        install(next);
        assert(!"expected flash power cut");
    }
}

static void test_cuts(const struct package *old, const struct package *next, bool rollover, bool old_valid) {
    struct package lower;
    const uint32_t old_floor = boot.state.floor, new_floor = bk_get_u32(next->h + 8);
    make_package(&lower, old_floor - 1, BOARD, 0);
    memcpy(snapshot, flash, sizeof flash);
    operation = erase_a_op = 0;
    assert(install(next) == BK_OK);
    const unsigned steps = operation, pending_write = pending_op, header_write = header_op;
    assert(rollover == (erase_a_op != 0));
    assert(pending_write && header_write > pending_write);

    for (unsigned step = 1; step <= steps; ++step) {
        for (unsigned part = 0; part < 3; ++part) {
            memcpy(flash, snapshot, sizeof flash);
            mount(0);
            operation = 0;
            reset_at = step;
            reset_part = part;
            try_cut(next);
            reset_at = 0;
            mount(0);
            bool started = step > pending_write || (step == pending_write && part == 2);
            bool complete = step > header_write || (step == header_write && part == 2);
            assert(boot.state.floor == (started ? new_floor : old_floor));
            assert(install(&lower) == BK_ROLLBACK);
            bool valid = bk_verify_installed(&boot);
            assert(valid == (complete || (!started && old_valid)));
            if (valid) {
                const struct package *expected = complete ? next : old;
                assert(!memcmp(flash + BK_APP_OFFSET, expected->image, sizeof expected->image));
                assert(!memcmp(flash + BK_HEADER_OFFSET, expected->h, sizeof expected->h));
                assert(!boot.state.pending_version);
            }
            for (size_t off = 0; off < BK_STATE_A; ++off) assert(flash[off] == 0xa5);
            for (size_t off = BK_FLASH_USED; off < sizeof flash; ++off) assert(flash[off] == 0x5a);
        }
    }
    memcpy(flash, snapshot, sizeof flash);
    mount(0);
}

static void power_loss(void) {
    struct package old, next, following;
    make_package(&old, 2, BOARD, 0);
    make_package(&next, 3, BOARD, 0);
    make_package(&following, 4, BOARD, 0);
    fresh();
    provision(&old);
    assert(bk_verify_installed(&boot));
    assert(boot.state.seq == 1);
    test_cuts(&old, &next, false, true);

    // Fill A, then B so completing the next install must erase a previously used A.
    for (unsigned i = 0; i < 15; ++i) assert(install(&old) == BK_OK);
    assert(boot.state.seq == 31 && boot.state.page >= BK_STATE_B);
    test_cuts(&old, &next, true, true);

    // A cut with durable pending in the final B page also forces rollover on BEGIN's FINISH.
    operation = 0;
    reset_at = 1;
    reset_part = 2;
    try_cut(&next);
    reset_at = 0;
    mount(0);
    assert(boot.state.seq == 32 && boot.state.floor == 3 && !bk_verify_installed(&boot));
    test_cuts(&old, &following, true, false);
}

int main(void) {
    uint8_t seed[32];
    FILE *rng = fopen("/dev/urandom", "rb");
    assert(rng && fread(seed, 1, sizeof seed, rng) == sizeof seed);
    assert(fclose(rng) == 0);
    crypto_ed25519_key_pair(secret, pub, seed);
    protocol();
    invalid_packages();
    power_loss();
    staged();
    crypto_wipe(secret, sizeof secret);
    puts("bkboot protocol, signature/digest/rollback, flash-cut and staged-install tests passed");
}
