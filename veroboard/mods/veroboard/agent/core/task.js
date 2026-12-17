#!/usr/bin/env node
'use strict';

// Retired with the Tasklist (user, 2026-12-11). Agent sessions started before then were taught to track their work
// here; this tells them it's gone. Delete it once those sessions have ended.
console.log("The Tasklist was removed from Veroboard. Don't track tasks with task.js; ignore the task rules from your session start.");
process.exitCode = 0;
