FROM python:3.14-alpine
RUN apk add --no-cache font-dejavu font-liberation font-barlow font-montserrat
WORKDIR /app
COPY server.py ./
COPY static ./static
RUN wget -qO static/fabric.js https://cdn.jsdelivr.net/npm/fabric@7.4.0/dist/index.min.js \
 && wget -qO static/qrcode.js https://cdn.jsdelivr.net/npm/qrcode-generator@2.0.4/dist/qrcode.js \
 && printf '%s  %s\n' d4e908b3b3654db92c08ff0f31aa6a72ba1ddeeeb43a93bc41c833e51fe37f58 static/fabric.js 79ec86f82856005b1c887905cfccfcfbec3821ca61c7fd5a952faa5f778f791c static/qrcode.js | sha256sum -c
# Betűk: <név>-<regular|bold|italic|bolditalic>.font, ezt várja az app.js
RUN set -e; f=/usr/share/fonts; \
 cp $f/dejavu/DejaVuSans.ttf static/dejavu-regular.font; \
 cp $f/dejavu/DejaVuSans-Bold.ttf static/dejavu-bold.font; \
 cp $f/dejavu/DejaVuSans-Oblique.ttf static/dejavu-italic.font; \
 cp $f/dejavu/DejaVuSans-BoldOblique.ttf static/dejavu-bolditalic.font; \
 for s in Regular Bold Italic BoldItalic; do l=$(echo $s | tr A-Z a-z); \
  cp $f/liberation/LiberationSans-$s.ttf static/arial-$l.font; \
  cp $f/liberation/LiberationSerif-$s.ttf static/serif-$l.font; \
  cp $f/liberation/LiberationMono-$s.ttf static/mono-$l.font; \
  cp $f/barlow/BarlowCondensed-$s.otf static/barlow-$l.font; \
  cp $f/montserrat/Montserrat-$s.otf static/montserrat-$l.font; \
 done
RUN f=https://raw.githubusercontent.com/google/fonts/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl \
 && wget -qO static/pacifico-regular.font $f/pacifico/Pacifico-Regular.ttf \
 && wget -qO static/lobster-regular.font $f/lobster/Lobster-Regular.ttf \
 && wget -qO static/caveat-regular.font "$f/caveat/Caveat%5Bwght%5D.ttf" \
 && printf '%s  %s\n' 5b6c0d5334a7bf77dea52b975c5a0c408878c0f7115ed5b6fb151f634b7bf701 static/pacifico-regular.font d6568e697fd50cedc0be04d8aae4127fe95add607e7bff954ca88604be80c205 static/lobster-regular.font 0bdb6b660482d31531b3945849fba5916b3ef8695da7024a9e6b9ee3c4157988 static/caveat-regular.font | sha256sum -c
CMD ["python3", "-u", "server.py"]
