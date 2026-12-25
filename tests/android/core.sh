#!/bin/sh
# Thử phần lõi Android trên máy tính, chỉ cần JDK.
set -e
cd "$(dirname "$0")/../.."
o=$(mktemp -d)
javac -encoding UTF-8 --release 11 -d "$o" android/app/src/main/java/vn/embedlist/Http.java android/app/src/main/java/vn/embedlist/Relay.java android/app/src/main/java/vn/embedlist/Lan.java
javac -encoding UTF-8 -cp "$o" -d "$o" tests/android/CoreTest.java
java -cp "$o" vn.embedlist.CoreTest
