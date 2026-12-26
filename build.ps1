.\.venv\Scripts\python -m PyInstaller --noconfirm --clean --onefile --windowed --icon Dawnly.ico --collect-all imageio_ffmpeg --hidden-import pystray._win32 --add-data "web;web" --name Dawnly app.py
