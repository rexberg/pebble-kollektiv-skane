#include <pebble.h>

// XS VM sizing. The Emery app heap is ~122 KB. At launch it must also hold the whole JS archive
// (loaded into RAM and mapped by fxMapArchive) plus ~1.3 KB of scratch, the archive's symbol ids
// and its MAPS section; a larger VM or archive fails with "fxMapArchive failed". Measured with
// LogInstrumentation (stress walkthrough with a 57-stop trip and route): stack peak ~2.6 KB; live
// chunks (strings) 9-13 KB after GC. Slots: 33-38 KB after GC at 45 KB (2026-12-27); at 44 KB
// (2026-12-28) ~41.8 KB stays in use while scrolling the 57-stop Arrivals list and GC runs about
// twice as often, with no failures. Chunks went 18 -> 17 KB and slots 45 -> 44 KB to give launch
// room for watch code. `node tools/archive-budget.js` after a build (see README).
#define XS_STACK  (4 * 1024)
#define XS_SLOT   (44 * 1024)
#define XS_CHUNK  (17 * 1024)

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
