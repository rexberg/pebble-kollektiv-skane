// Reports how much C heap the watch needs at launch to load and map the JS archive. The archive
// itself is loaded into RAM (applib_resource_mmap_or_load; fxMapArchive writes into it), so every
// byte of watch code counts, plus a 1 KB + 256 B scratch buffer, 2 bytes per symbol id and the
// MAPS section. The Emery app heap left after the system and the XS VM (src/c/mdbl.c) must cover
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
const need = b.length + 1024 + 256 + ids * 2 + ((sizes.MAPS || 8) - 8);
// Calibrated in the emulator on 2026-12-27 with a 4/45/18 KB VM (68,608 B): an archive of
// 45,864 B (need 53,286) launched; 46,027 B (need 53,469) failed with "fxMapArchive failed".
// A smaller VM in src/c/mdbl.c leaves that much more C heap, so the limits move with it.
const CAL_VM = 68608;
const mdbl = fs.readFileSync(require('path').join(__dirname, '../src/c/mdbl.c'), 'utf8');
const kb = (name) => Number((mdbl.match(new RegExp('#define\\s+' + name + '\\s+\\((\\d+) \\* 1024\\)')) || [])[1]) * 1024;
const vm = kb('XS_STACK') + kb('XS_SLOT') + kb('XS_CHUNK');
if (!vm) { console.log('could not read the VM size from src/c/mdbl.c'); process.exit(2); }
const LAST_OK = 53286 + CAL_VM - vm, FIRST_FAIL = 53469 + CAL_VM - vm;
console.log(`archive ${b.length} B, code ${sizes.MODS} B, symbols ${ids}, maps ${sizes.MAPS} B; VM ${vm / 1024} KB`);
console.log(`launch needs ~${need} B; estimated limit ${LAST_OK} B (${LAST_OK - need} B left)`);
if (need >= FIRST_FAIL) { console.log('OVER BUDGET: the app will likely fail to launch'); process.exit(1); }
if (need > LAST_OK) console.log('TIGHT: past the last size known to launch; check it launches');
