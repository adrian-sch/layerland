import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { viteSingleFile } from 'vite-plugin-singlefile';
// Alles (Worker, WASM, CSS) landet in einer einzigen HTML-Datei, die per Doppelklick startet.
// Klassischer Worker (iife): Module-Worker sind unter file:// gesperrt.
export default defineConfig({ base: './', plugins: [viteSingleFile()], build: { target: 'es2022', chunkSizeWarningLimit: 5000 }, resolve: { alias: { 'node:module': fileURLToPath(new URL('./src/node-stub.ts', import.meta.url)) } }, worker: { format: 'iife', rolldownOptions: { output: { codeSplitting: false } } } });
