FROM alpine:3.24
RUN apk add --no-cache curl tzdata coreutils
COPY backup.sh restore.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/backup.sh /usr/local/bin/restore.sh \
 && echo "30 2 * * * /usr/local/bin/backup.sh" > /etc/crontabs/root
# busybox crond im Vordergrund, Ausgabe ins Container-Log
CMD ["crond", "-f", "-l", "8", "-L", "/dev/stdout"]
