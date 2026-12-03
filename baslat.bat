@echo off
rem Grand Race Master - yerel sunucuyu baslatir: http://localhost:8081
cd /d "%~dp0"
echo Grand Race Master: http://localhost:8081  (kapatmak icin Ctrl+C)
start "" http://localhost:8081
php -S localhost:8081
