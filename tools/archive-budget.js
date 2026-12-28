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
// Launch results measured in the emulator, by VM config (stack/slot/chunk KB): the largest `need`
// seen to launch. The limit is NOT linear in archive or VM size: at 4/45/17 a need of 53,469
// launched while 53,383 (fewer log strings, two more symbols) and 53,791 failed, and taking 1 KB
// from the VM gained anywhere from ~0 to ~1 KB. So anything past a tested size must be launched
// in the emulator before it goes on a watch (pebble logs shows "fxMapArchive failed" if not).
const KNOWN_OK = {
  '4/45/18': 53286,  // 2026-12-27; 53,469 failed
  '4/45/17': 53469,  // 2026-12-28; 53,383 and 53,791 failed
  '4/44/17': 53791,  // 2026-12-28; backlight keep-alive, stress walkthrough passed
};
const mdbl = fs.readFileSync(require('path').join(__dirname, '../src/c/mdbl.c'), 'utf8');
const kb = (name) => Number((mdbl.match(new RegExp('#define\\s+' + name + '\\s+\\((\\d+) \\* 1024\\)')) || [])[1]);
const cfg = [kb('XS_STACK'), kb('XS_SLOT'), kb('XS_CHUNK')];
if (cfg.some((v) => !v)) { console.log('could not read the VM size from src/c/mdbl.c'); process.exit(2); }
const key = cfg.join('/'), ok = KNOWN_OK[key];
console.log(`archive ${b.length} B, code ${sizes.MODS} B, symbols ${ids}, maps ${sizes.MAPS} B; VM ${key} KB`);
if (ok === undefined) { console.log(`launch needs ~${need} B; VM ${key} is untested: launch it in the emulator, then add it to KNOWN_OK`); process.exit(1); }
if (need > ok) { console.log(`launch needs ~${need} B, ${need - ok} B past the largest tested (${ok} B): launch it in the emulator before installing`); process.exit(1); }
console.log(`launch needs ~${need} B; ${ok} B is known to launch with VM ${key} (${ok - need} B under)`);
