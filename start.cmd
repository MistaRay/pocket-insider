@echo off
title Pocket Insider
cd /d "%~dp0"
node --max-old-space-size=64 --max-semi-space-size=1 server.js --open
pause
