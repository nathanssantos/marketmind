#!/usr/bin/env node
import { captureGallery } from '../../packages/mcp-screenshot/dist/capture.js';
import { session } from '../../packages/mcp-screenshot/dist/session.js';

const result = await captureGallery({
  tabs: 'all',
  modals: 'all',
  mainScreen: true,
  themes: ['dark', 'light'],
});

console.log(`captures: ${result.captures.length}`);
console.log(`gallery:  ${result.galleryHtmlPath}`);
console.log(`session:  ${result.sessionDir}`);

await session.close();
