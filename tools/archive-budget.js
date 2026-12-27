// Reports how much C heap the watch borrows to map the JS archive at launch (fxMapArchive):
// a 1 KB + 256 B scratch buffer, 2 bytes per symbol id, and a copy of the MAPS section.
// The Emery app heap left after the frame buffer, system and XS VM (src/c/mdbl.c) must cover
// this or the app dies at launch with "fxMapArchive failed". Run after `pebble build`.
const fs = require('fs');
const path = process.argv[2] || 'build/mods/emery/mc.xsa';
const b = fs.readFileSync(path);
const sizes = {};
(function walk(off, end) {
  while (off < end) {
    const size = b.readUInt32BE(off), type = b.toString('latin1', off + 4, off + 8);
    sizes[type] = size;
    if (type === 'XS_A') walk(off + 8, off + size);
    off += size;
  }
})(0, b.length);
const ids = Math.floor(((sizes.IDEN || 8) - 8) / 2);
const need = 1024 + 256 + ids * 2 + ((sizes.MAPS || 8) - 8);
// Measured 2026-12-27 with LogInstrumentation: ~11.8 KB of C heap free at mapping time with a
// 4/45/18 KB VM. Keep ~1.5 KB for allocator overhead and fragmentation.
const AVAILABLE = 11800, SAFETY = 1500;
console.log(`archive ${b.length} B, code ${sizes.MODS} B, symbols ${ids}, maps ${sizes.MAPS} B`);
console.log(`launch needs ~${need} B of C heap; budget ${AVAILABLE - SAFETY} B (${AVAILABLE - SAFETY - need} B left)`);
if (need > AVAILABLE - SAFETY) { console.log('OVER BUDGET: the app will likely fail to launch'); process.exit(1); }
