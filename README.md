# Blockfehde Web

Das eigene N64-Spiel „Blockfehde“ im Browser, online mit bis zu 4 Spielern.

- `rom/`: die Original-Spieldateien (2 Spieler und 3 bis 4 Spieler), Version 10
- `app.js`: Lobby, Bild- und Tonübertragung (WebRTC), PS5-Belegung wie auf dem RetroPie
- `ejs/`: N64-Emulator [EmulatorJS](https://github.com/EmulatorJS/EmulatorJS) 4.2.3 mit mupen64plus-next, GPL-3.0 (`ejs/LICENSE`). Einzige Änderung: Update-Abfrage in `src/emulator.js` entfernt
