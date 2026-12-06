@echo off
cd /d "%~dp0"
start "" pythonw.exe scripts\serve.py --open
