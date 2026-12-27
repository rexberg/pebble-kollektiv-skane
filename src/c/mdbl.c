#include <pebble.h>

// XS VM sizing. The defaults are too small for this app (screens + protocol
// decoding); the Emery app heap is ~122 KB, so leave headroom for the firmware.
#define XS_STACK  (6 * 1024)
#define XS_SLOT   (40 * 1024)
#define XS_CHUNK  (28 * 1024)

int main(void) {
  Window *w = window_create();
  window_stack_push(w, true);

  ModdableCreationRecord cr = {
    .recordSize = sizeof(cr),
    .stack = XS_STACK,
    .slot = XS_SLOT,
    .chunk = XS_CHUNK,
#ifdef PBL_DEBUG
    // Built with `pebble build --debug`: enable xsbug and memory instrumentation.
    .flags = kModdableCreationFlagDebug | kModdableCreationFlagLogInstrumentation,
#else
    .flags = 0,
#endif
  };
  moddable_createMachine(&cr);

  window_destroy(w);
}
