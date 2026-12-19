/**
 * Full operation registry, assembled from light modules only (Alpha.6).
 *
 * Importing this file must never pull in the Broker, the native worker, or
 * three.js: catalog.ts, app/extensions.ts and refinement/operations.ts are
 * pure data plus app/guard. That is what lets `headless/cli.ts --help`,
 * `capabilities` and `describe` answer in a bare checkout — no node_modules,
 * no built native core — while Engine uses the identical registry for real
 * commands, so discovery can never drift from execution.
 */
import {operations as extensions} from '../app/extensions';
import {operations as sessions} from '../refinement/operations';
import {catalog,type Registry} from './catalog';

export const operations:Registry=catalog(extensions,sessions);
