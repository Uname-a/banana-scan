// SPDX-License-Identifier: AGPL-3.0-only
// The words of what Banana Scan adds to ScanRuler's app, in a file of their
// own so that a merge from ScanRuler does not meet them (docs/upstream.md).
// A sentence of ScanRuler's that Banana Scan changed is changed where it
// stands, in the other files.

export default {
  // ---- What the mesh worker says while it works ----------------------------------
  'worker.curvature.progress': 'Reading the curvature — {percent}%…',
} as const
