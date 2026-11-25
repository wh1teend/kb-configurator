#include "bkboot.h"
#include "pico/unique_id.h"
#include "tusb.h"

static const tusb_desc_device_t device = {
    .bLength = sizeof(tusb_desc_device_t),
    .bDescriptorType = TUSB_DESC_DEVICE,
    .bcdUSB = 0x0200,
    .bMaxPacketSize0 = CFG_TUD_ENDPOINT0_SIZE,
    .idVendor = BK_USB_VID,
    .idProduct = BK_USB_PID,
    .bcdDevice = 0x0100,
    .iManufacturer = 1,
    .iProduct = 2,
    .iSerialNumber = 3,
    .bNumConfigurations = 1,
};

static const uint8_t report[] = {
    0x06, 0x60, 0xff, // Usage Page 0xFF60
    0x09, 0x61,       // Usage 0x61
    0xa1, 0x01,       // Application Collection
    0x15, 0x00,       // Logical Minimum 0
    0x26, 0xff, 0x00, // Logical Maximum 255
    0x75, 0x08,       // Report Size 8
    0x95, BK_REPORT_SIZE,
    0x09, 0x62,
    0x81, 0x02,       // Input (Data, Variable, Absolute)
    0x95, BK_REPORT_SIZE,
    0x09, 0x63,
    0x91, 0x02,       // Output (Data, Variable, Absolute)
    0xc0,
};

static const uint8_t configuration[] = {
    TUD_CONFIG_DESCRIPTOR(1, 1, 0, TUD_CONFIG_DESC_LEN + TUD_HID_INOUT_DESC_LEN, 0, 100),
    TUD_HID_INOUT_DESCRIPTOR(0, 0, HID_ITF_PROTOCOL_NONE, sizeof(report), 0x01, 0x81, BK_REPORT_SIZE, 1),
};

const uint8_t *tud_descriptor_device_cb(void) {
    return (const uint8_t *)&device;
}

const uint8_t *tud_descriptor_configuration_cb(uint8_t index) {
    return index == 0 ? configuration : NULL;
}

const uint8_t *tud_hid_descriptor_report_cb(uint8_t instance) {
    return instance == 0 ? report : NULL;
}

const uint16_t *tud_descriptor_string_cb(uint8_t index, uint16_t langid) {
    (void)langid;
    static const char *const names[] = {NULL, "BastardKB", "bkboot"};
    enum { SERIAL_LEN = PICO_UNIQUE_BOARD_ID_SIZE_BYTES * 2 };
    static uint16_t desc[SERIAL_LEN + 1];
    if (index == 0) {
        desc[0] = TUSB_DESC_STRING << 8 | 4;
        desc[1] = 0x0409;
        return desc;
    }
    char serial[SERIAL_LEN + 1];
    const char *name;
    if (index == 3) {
        pico_get_unique_board_id_string(serial, sizeof serial);
        name = serial;
    } else if (index < TU_ARRAY_SIZE(names)) {
        name = names[index];
    } else {
        return NULL;
    }
    unsigned len = 0;
    for (; name[len]; ++len) desc[len + 1] = name[len];
    desc[0] = TUSB_DESC_STRING << 8 | (2 * (len + 1));
    return desc;
}
