import { buildApplication } from '@mosaic-base/app-build';
import definition from './app.mosaic.mjs';

await buildApplication({ root: import.meta.dirname, definition });
