// node tests/ios.test.js    phần chỉ iOS và Android dùng; phần giống bản Rust nằm ở tests/shared
const A = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const C = new Function(fs.readFileSync(path.join(__dirname, "../ios/web-src/core.js"), "utf8") + ";return Core")();
A.deepEqual(C.cues("WEBVTT\n\nNOTE x\n\n1\n00:01.500 --> 00:03.000 align:start\n<c.x>Xin</c> chào\ndòng 2\n\n01:00:00.000 --> 01:00:01.000\nHết"), [[1.5, 3, "Xin chào\ndòng 2"], [3600, 3601, "Hết"]]);
A.deepEqual(C.cues("1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>A</i>\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nB"), [[1, 2.5, "A"], [3, 4, "B"]]);
A.deepEqual(C.cues("[Events]\nFormat: x\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an8}Chào, bạn\\Nnhé"), [[1, 2, "Chào, bạn\nnhé"]]);
console.log("ok");
require("./shared/core.test.js");
