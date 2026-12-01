#!/usr/bin/env bash
# setup.sh - Chuan bi thu muc du lieu truoc khi chay Docker.
# Container chay user 'node' (UID 1000) -> thu muc phai thuoc UID 1000 de ghi cred.
set -e
cd "$(dirname "$0")"
mkdir -p cookies zalo_data
chown -R 1000:1000 cookies zalo_data
chmod 700 cookies zalo_data
echo "OK: cookies/ va zalo_data/ da san sang cho user node (UID 1000)."
