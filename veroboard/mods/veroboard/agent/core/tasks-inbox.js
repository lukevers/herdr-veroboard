#!/usr/bin/env node
'use strict';

// Retired with the Tasklist (user, 2026-12-11). Agent sessions started before then still run this as their prompt hook
// (Quiet tasks) until they restart, and Connect takes the hook out; it does nothing. Delete it once no session runs it.
process.exitCode = 0;
