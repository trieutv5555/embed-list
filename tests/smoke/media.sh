#!/bin/bash
set -e
mkdir -p media shots && cd media
ffmpeg -loglevel error -y -f lavfi -i testsrc=s=1280x720:r=25:d=120 -f lavfi -i sine=d=120 -filter_complex "[0:v]split=2[a][b];[b]scale=640:360[c]" \
  -map "[a]" -map 1:a -map "[c]" -map 1:a -c:v libx264 -preset ultrafast -pix_fmt yuv420p -profile:v main -g 50 -b:v:0 1500k -b:v:1 400k -c:a aac \
  -f hls -hls_time 4 -hls_list_size 0 -hls_playlist_type vod -var_stream_map "v:0,a:0 v:1,a:1" -master_pl_name master.m3u8 -hls_segment_filename 'v%v_%d.ts' 'v%v.m3u8'
ffmpeg -loglevel error -y -f lavfi -i testsrc2=s=1000x1500:d=1 -frames:v 1 poster.jpg
printf 'WEBVTT\n\n00:00.000 --> 02:00.000\nPhụ đề tiếng Việt chạy được\n' > subtitle.vtt
ls | wc -l
