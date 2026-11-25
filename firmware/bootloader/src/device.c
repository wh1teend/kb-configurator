#include <string.h>

#include "bkboot.h"
#include "board.h"
#include "hardware/flash.h"
#include "hardware/regs/m0plus.h"
#include "hardware/structs/scb.h"
#include "hardware/structs/watchdog.h"
#include "hardware/sync.h"
#include "hardware/watchdog.h"
#include "pico/time.h"
#include "tusb.h"

_Static_assert(BK_STATE_A + BK_SECTOR_SIZE == BK_STATE_B, "journal sectors must be adjacent");
_Static_assert(BK_STATE_B + BK_SECTOR_SIZE == BK_APP_OFFSET, "app must follow journal");
_Static_assert(BK_SECTOR_SIZE == FLASH_SECTOR_SIZE && BK_PAGE_SIZE == FLASH_PAGE_SIZE, "flash geometry");
_Static_assert(BK_FLASH_USED % BK_SECTOR_SIZE == 0 && BK_APP_REGION_END % BK_SECTOR_SIZE == 0,
               "app/header/backing boundaries must be sector-aligned");
_Static_assert(BK_XIP_BASE + BK_FLASH_USED <= BK_APP_REGION_END && BK_APP_REGION_END <= 0x11000000u,
               "writes must stop before QMK backing and lie within the flash window");
_Static_assert(BK_STAGING_OFFSET >= BK_FLASH_USED && BK_XIP_BASE + BK_STAGING_OFFSET + BK_STAGING_SIZE <= BK_APP_REGION_END,
               "staged packages lie between the app header and QMK backing");
_Static_assert(BK_HEADER_SIZE + BK_MAX_IMAGE <= BK_STAGING_SIZE, "a whole package fits in staging");

static struct bkboot boot;
volatile uint32_t bkboot_boot_verify_us;

static bool flash_range_allowed(uint32_t offset, uint32_t length) {
    return offset >= BK_STATE_A && offset < BK_FLASH_USED && length <= BK_FLASH_USED - offset;
}

static void erase_sector(uint32_t offset) {
    hard_assert(flash_range_allowed(offset, BK_SECTOR_SIZE) && offset % BK_SECTOR_SIZE == 0);
    uint32_t irq = save_and_disable_interrupts();
    flash_range_erase(offset, BK_SECTOR_SIZE);
    restore_interrupts(irq);
}

static void program_page(uint32_t offset, const uint8_t page[BK_PAGE_SIZE]) {
    hard_assert(flash_range_allowed(offset, BK_PAGE_SIZE) && offset % BK_PAGE_SIZE == 0);
    uint32_t irq = save_and_disable_interrupts();
    flash_range_program(offset, page, BK_PAGE_SIZE);
    restore_interrupts(irq);
}

static void __attribute__((noreturn)) jump_app(void) {
    const uint8_t *vectors = (const uint8_t *)BK_APP_ADDRESS;
    const uint32_t sp = bk_get_u32(vectors), reset = bk_get_u32(vectors + 4);
    save_and_disable_interrupts();
    *(volatile uint32_t *)(PPB_BASE + M0PLUS_SYST_CSR_OFFSET) = 0;
    *(volatile uint32_t *)(PPB_BASE + M0PLUS_NVIC_ICER_OFFSET) = UINT32_MAX;
    *(volatile uint32_t *)(PPB_BASE + M0PLUS_NVIC_ICPR_OFFSET) = UINT32_MAX;
    scb_hw->icsr = M0PLUS_ICSR_PENDSTCLR_BITS | M0PLUS_ICSR_PENDSVCLR_BITS;
    scb_hw->vtor = BK_APP_ADDRESS;
    __asm volatile("dsb\n isb\n msr msp, %0\n cpsie i\n bx %1" : : "r"(sp), "r"(reset) : "memory");
    __builtin_unreachable();
}

static enum { IDLE, RECEIVED, REPLY_READY, REBOOT_IN_FLIGHT, REBOOT_ACKED } phase;
static uint8_t request[BK_REPORT_SIZE], reply[BK_REPORT_SIZE];

uint16_t tud_hid_get_report_cb(uint8_t instance, uint8_t report_id, hid_report_type_t type,
                               uint8_t *buffer, uint16_t length) {
    (void)instance;
    (void)report_id;
    (void)type;
    (void)buffer;
    (void)length;
    return 0;
}

void tud_hid_set_report_cb(uint8_t instance, uint8_t report_id, hid_report_type_t type,
                           const uint8_t *buffer, uint16_t length) {
    if (phase != IDLE || instance != 0 || report_id != 0 || length != BK_REPORT_SIZE ||
        (type != HID_REPORT_TYPE_INVALID && type != HID_REPORT_TYPE_OUTPUT)) return;
    memcpy(request, buffer, BK_REPORT_SIZE);
    phase = RECEIVED;
}

void tud_hid_report_complete_cb(uint8_t instance, const uint8_t *report, uint16_t length) {
    if (phase == REBOOT_IN_FLIGHT) {
        phase = instance == 0 && length == BK_REPORT_SIZE && report[0] == BK_REBOOT ? REBOOT_ACKED : IDLE;
    }
}

void tud_umount_cb(void) {
    if (phase != REBOOT_ACKED) phase = IDLE;
    boot.header_received = boot.image_received = 0;
}

int main(void) {
    const uint32_t boot_request = watchdog_hw->scratch[0];
    const bool stay = boot_request == BK_SCRATCH_MAGIC;
    watchdog_hw->scratch[0] = 0;
    const struct bk_flash flash = {(const uint8_t *)BK_XIP_BASE, erase_sector, program_page};
    bk_init(&boot, flash, BK_BOARD_ID, BK_DEVICE_HALF, board_public_key);
    uint64_t start = time_us_64();
    bool app_valid = bk_verify_installed(&boot);
    bkboot_boot_verify_us = (uint32_t)(time_us_64() - start);
    if (boot_request == BK_STAGED_MAGIC) {
        // Sent by the app after the other half streamed it a package; a rejected one changes nothing.
        bk_install_staged(&boot);
        app_valid = boot.app_valid;
    }
    if (app_valid && !stay) jump_app();

    tusb_init();
    for (;;) {
        tud_task();
        if (phase == RECEIVED) {
            bk_report(&boot, request, reply);
            phase = REPLY_READY;
        }
        if (phase == REPLY_READY && tud_hid_ready() && tud_hid_report(0, reply, BK_REPORT_SIZE)) {
            phase = reply[0] == BK_REBOOT ? REBOOT_IN_FLIGHT : IDLE;
        }
        if (phase == REBOOT_ACKED) {
            tud_disconnect();
            busy_wait_ms(10);
            watchdog_reboot(0, 0, 0);
            for (;;) tight_loop_contents();
        }
    }
}
