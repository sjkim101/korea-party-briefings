#!/bin/zsh
cd -- "${0:A:h}" || exit 1
for interpreter in .venv/bin/python python3 /Library/Frameworks/Python.framework/Versions/3.13/bin/python3; do
  if "$interpreter" -c 'import sys, requests, bs4; sys.exit(sys.version_info < (3, 10))' 2>/dev/null; then
    exec "$interpreter" -B server.py --open
  fi
done
print 'README의 설치 명령으로 Python 3.10 이상과 필요한 패키지를 준비해 주세요.'
read '?Enter를 누르면 닫습니다.'
