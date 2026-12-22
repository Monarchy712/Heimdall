/** Look at the built page on this computer, under the same path as on GitHub Pages: npm run preview:web */
import { serve } from "./test/browser.js";

const { url } = await serve();
console.log(`The page is at ${url}   (Ctrl+C stops it)`);
