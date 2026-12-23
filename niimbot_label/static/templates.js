// Kész címkesablonok. A name a címke szövege és a fordítás kulcsa, az icon az icons.json kulcsa.
// style: plain = ikon + szöveg, frame = díszkeretben, pair = ikon mindkét oldalon, line = díszvonallal, dark = fekete alapon fehér. date: a mai dátum a második sorban.
const GROUPS = [
  { name: "Konyha", font: "Liberation Serif", style: "frame", items: [
    { name: "Só", icon: "salt" }, { name: "Cukor", icon: "jar" }, { name: "Liszt", icon: "sheaf-of-rice" }, { name: "Rizs", icon: "cooked-rice" },
    { name: "Tészta", icon: "spaghetti" }, { name: "Paprika", icon: "hot-pepper" }, { name: "Fokhagyma", icon: "garlic" }, { name: "Fűszerek", icon: "herb" },
    { name: "Kávé", icon: "hot-beverage" }, { name: "Tea", icon: "teapot" }, { name: "Méz", icon: "honey-pot" },
    { name: "Házi süti", icon: "cookie", icon2: "cupcake", style: "pair", font: "Pacifico" },
  ] },
  { name: "Kamra és fagyasztó", font: "Barlow Condensed", style: "plain", items: [
    { name: "Lekvár", icon: "strawberry", date: true, font: "Lobster" }, { name: "Savanyúság", icon: "cucumber", date: true, font: "Lobster" },
    { name: "Szörp", icon: "cherries", date: true, font: "Lobster" }, { name: "Leves", icon: "pot-of-food", date: true }, { name: "Hús", icon: "cut-of-meat", date: true },
    { name: "Hal", icon: "fish", date: true }, { name: "Zöldség", icon: "broccoli", date: true }, { name: "Gomba", icon: "brown-mushroom", date: true },
    { name: "Lefagyasztva", icon: "snowflake", date: true }, { name: "Felbontva", icon: "canned-food", date: true },
  ] },
  { name: "Ünnepek", font: "Pacifico", style: "line", items: [
    { name: "Boldog karácsonyt!", icon: "christmas-tree" }, { name: "Kellemes ünnepeket!", icon: "snowman", font: "Caveat" },
    { name: "Boldog új évet!", icon: "clinking-glasses", font: "Lobster" }, { name: "A Mikulástól", icon: "santa-claus", font: "Caveat" },
    { name: "Boldog szülinapot!", icon: "birthday-cake", icon2: "balloon", style: "pair" }, { name: "Kellemes húsvétot!", icon: "rabbit", icon2: "tulip", style: "pair", font: "Caveat" },
    { name: "Ajándék", icon: "wrapped-gift", style: "frame", font: "Lobster" }, { name: "Szeretettel", icon: "heart-with-ribbon" },
    { name: "Köszönöm!", icon: "bouquet" },
  ] },
  { name: "Otthon", font: "Montserrat", style: "plain", items: [
    { name: "Karácsonyi díszek", icon: "glowing-star", font: "Lobster" }, { name: "Szerszámok", icon: "toolbox" }, { name: "Varrás", icon: "thread", font: "Pacifico" }, { name: "Gyógyszerek", icon: "pill" },
    { name: "Játékok", icon: "teddy-bear", font: "Lobster" }, { name: "Téli ruhák", icon: "scarf" }, { name: "Iratok", icon: "file-folder" }, { name: "Kábelek", icon: "electric-plug" },
    { name: "Elemek", icon: "battery" }, { name: "Kulcsok", icon: "key" }, { name: "Kisállat", icon: "paw-prints", font: "Pacifico" }, { name: "Növények", icon: "potted-plant", font: "Pacifico" },
  ] },
  { name: "Iskola", font: "Caveat", style: "line", items: [
    { name: "Matek", icon: "triangular-ruler" }, { name: "Irodalom", icon: "open-book" }, { name: "Nyelvtan", icon: "pencil" }, { name: "Angol", icon: "speech-balloon" },
    { name: "Történelem", icon: "classical-building" }, { name: "Biológia", icon: "seedling" }, { name: "Kémia", icon: "alembic" }, { name: "Földrajz", icon: "world-map" },
    { name: "Rajz", icon: "artist-palette" }, { name: "Ének", icon: "musical-notes" },
  ] },
  { name: "Figyelmeztetés", font: "Montserrat", style: "dark", items: [
    { name: "Törékeny", icon: "wine-glass" }, { name: "Vigyázz, forró!", icon: "fire" }, { name: "Vigyázat, áram!", icon: "high-voltage" }, { name: "Ne nyúlj hozzá!", icon: "prohibited" },
    { name: "Fontos", icon: "warning" },
  ] },
];
