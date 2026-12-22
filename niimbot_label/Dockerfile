FROM python:3.14-alpine
RUN apk add --no-cache font-dejavu
WORKDIR /app
COPY server.py ./
COPY static ./static
RUN wget -qO static/fabric.js https://cdn.jsdelivr.net/npm/fabric@7.4.0/dist/index.min.js \
 && wget -qO static/qrcode.js https://cdn.jsdelivr.net/npm/qrcode-generator@2.0.4/dist/qrcode.js \
 && printf '%s  %s\n' d4e908b3b3654db92c08ff0f31aa6a72ba1ddeeeb43a93bc41c833e51fe37f58 static/fabric.js 79ec86f82856005b1c887905cfccfcfbec3821ca61c7fd5a952faa5f778f791c static/qrcode.js | sha256sum -c \
 && cp /usr/share/fonts/dejavu/DejaVuSans.ttf /usr/share/fonts/dejavu/DejaVuSans-Bold.ttf static/
CMD ["python3", "-u", "server.py"]
