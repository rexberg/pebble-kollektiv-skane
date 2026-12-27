#include <pebble.h>

// XS VM sizing. The Emery app heap is ~122 KB, of which ~46 KB goes to the frame buffer and
// system, and mapping the JS archive at startup needs several KB of C heap on top of the VM.
// Measured with LogInstrumentation (2026-12-27): stack peak ~2.6 KB; live chunk 8-14 KB after GC;
// slots ~31 KB right after startup (runtime, fonts, UI) and ~40 KB on the vehicle map with a
// 57-stop route, so slots get most of the space. Raising the total starves the C heap
// ("fxMapArchive failed" at launch): mapping borrows ~1.3 KB + the archive's SYMB ids + a copy
// of its MAPS section from the C heap (`node tools/archive-budget.js` after a build).
// Re-measure when adding features: see README.
#define XS_STACK  (4 * 1024)
#define XS_SLOT   (45 * 1024)
#define XS_CHUNK  (18 * 1024)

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
