import { encodeCardList, type MagicDatasetCard, textSearchKey } from "./magicDataset"

function effect(names: string, text: RegExp, type?: RegExp, exclude?: RegExp) {
  const aliases = names.split("|")
  return {
    id: aliases[0],
    aliases,
    text,
    type,
    exclude,
  }
}

const OTHER_PLAYER_SEARCHES = /\b(?:controller|that player) (?:may )?search(?:es)?\b/

export const CARD_EFFECTS = [
  effect("commander tax", /\bfrom the command zone\b/),
  effect(
    "ramp|mana acceleration|accelerant",
    /\badd (?:[wubrgc] |[wubrgc]$|\w+ mana|mana)|\bland cards?\b.{0,110}\bonto the battlefield|\bplay (?:an additional|two additional|three additional) lands?\b|\bcreate\b.{0,60}\btreasure tokens?\b/,
    /^(?!.*\bland\b)/,
    OTHER_PLAYER_SEARCHES,
  ),
  effect(
    "land ramp|ramp lands|land acceleration",
    /\bland cards?\b.{0,110}\bonto the battlefield|\bplay (?:an additional|two additional|three additional) lands?\b/,
    undefined,
    OTHER_PLAYER_SEARCHES,
  ),
  effect(
    "mana rock|mana rocks|mana artifact",
    /\badd (?:[wubrgc]\b|\w+ mana|mana)/,
    /\bartifact\b/,
  ),
  effect(
    "mana dork|mana dorks|mana creature",
    /\badd (?:[wubrgc]\b|\w+ mana|mana)/,
    /^(?!.*\bland\b).*\bcreature\b/,
  ),
  effect(
    "ritual|burst mana|fast mana",
    /\badd (?:[wubrgc]\b|\w+ mana|mana)/,
    /^(?!.*\bland\b).*\b(?:instant|sorcery)\b/,
  ),
  effect(
    "mana fixing|color fixing|colour fixing|fixing",
    /\b(?:mana of any (?:one )?colou?r|mana in any combination of colou?rs|mana of any type|basic land card)\b/,
    undefined,
    OTHER_PLAYER_SEARCHES,
  ),
  effect("treasure|treasure maker|treasure tokens", /\bcreate\b.{0,90}\btreasure tokens?\b/),
  effect(
    "mana doubler|double mana",
    /\bfor mana\b.{0,60}\b(?:additional|twice|three times)\b|\b(?:twice|three times) (?:that|as) much\b.{0,30}\bmana\b/,
  ),
  effect("land untap|untap lands", /\buntap\b.{0,60}\blands?\b/),
  effect(
    "extra land|extra land drops|additional land drops|play extra lands",
    /\bplay (?:an additional|two additional|three additional|any number of) lands?\b/,
  ),
  effect(
    "land tutor|find lands|fetch land|fetchland",
    /\bsearch your library\b.{0,100}\bland cards?\b/,
    undefined,
    OTHER_PLAYER_SEARCHES,
  ),
  effect("tutor|search library|tutors", /\bsearch your library\b.{0,150}\b(?:card|cards)\b/),
  effect("creature tutor|find creature", /\bsearch your library\b.{0,90}\bcreature card\b/),
  effect("artifact tutor|find artifact", /\bsearch your library\b.{0,90}\bartifact card\b/),
  effect(
    "enchantment tutor|find enchantment",
    /\bsearch your library\b.{0,90}\benchantment card\b/,
  ),
  effect("equipment tutor|find equipment", /\bsearch your library\b.{0,90}\bequipment card\b/),
  effect(
    "instant tutor|sorcery tutor|spell tutor",
    /\bsearch your library\b.{0,90}\b(?:instant|sorcery)\b/,
  ),
  effect("topdeck tutor|tutor to top", /\bsearch your library\b.{0,180}\b(?:on top|on the top)\b/),
  effect(
    "draw|card draw|draw cards|draw engine",
    /\bdraw (?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|x|that many|cards equal|a number of)\b/,
  ),
  effect("cantrip|cantrips", /\bdraw a card\b/, /\b(?:instant|sorcery)\b/),
  effect("loot|looting|looter", /\bdraw\b.{0,60}\bthen discard\b/),
  effect("rummage|rummaging", /\bdiscard\b.{0,85}\bdraw\b/),
  effect(
    "wheel|wheels|wheel effect",
    /\b(?:each player|each opponent|all players)\b.{0,110}\b(?:discards?|shuffles?)\b.{0,100}\bhand\b.{0,150}\bdraw|\beach player draws seven cards\b/,
  ),
  effect(
    "impulse draw|impulse|exile draw",
    /\bexile\b.{0,65}\b(?:top|library)\b.{0,180}\b(?:play|cast)\b/,
  ),
  effect("scry|scrying", /\bscry\b/),
  effect("surveil|surveilling", /\bsurveil\b/),
  effect(
    "topdeck manipulation|library manipulation|top of library",
    /\blook at the top\b.{0,100}\blibrary\b/,
  ),
  effect(
    "card selection|dig|digging",
    /\blook at the top\b.{0,150}\b(?:hand|put)\b|\bscry\b|\bsurveil\b/,
  ),
  effect("draw doubler|double draw", /\b(?:draw|draws)\b.{0,100}\b(?:instead|additional|twice)\b/),
  effect("no maximum hand size|unlimited hand size", /\bno maximum hand size\b/),
  effect(
    "removal|spot removal|kill spell",
    /\b(?:destroy|exile) (?:target|up to (?:one|two|three) target)\b.{0,70}\b(?:creature|permanent|artifact|enchantment|planeswalker)\b|\btarget (?:creature|opponent|player)\b.{0,55}\bsacrifices\b|\bdeals?\b.{0,65}\bdamage to (?:any target|target creature)\b/,
  ),
  effect(
    "creature removal|kill creature|creature kill",
    /\b(?:destroy|exile) target\b.{0,60}\bcreature\b|\btarget (?:player|opponent) sacrifices\b.{0,35}\bcreature\b|\bdamage to (?:any target|target creature)\b/,
  ),
  effect("exile removal|exile creature", /\bexile target\b.{0,60}\b(?:creature|permanent)\b/),
  effect(
    "artifact removal|destroy artifacts|artifact destruction",
    /\b(?:destroy|exile) (?:all|target|up to \w+ target)\b.{0,60}\b(?:artifacts?|permanents?)\b/,
  ),
  effect(
    "enchantment removal|destroy enchantments|enchantment destruction",
    /\b(?:destroy|exile) (?:all|target|up to \w+ target)\b.{0,60}\b(?:enchantments?|permanents?)\b/,
  ),
  effect(
    "land destruction|destroy lands|land removal",
    /\bdestroy (?:all|target|each)\b.{0,35}\blands?\b/,
  ),
  effect(
    "board wipe|boardwipe|wrath|sweeper|mass removal|wipe the board",
    /\b(?:destroy|exile) all\b.{0,65}\b(?:creatures|nonland permanents|permanents)\b|\ball creatures\b.{0,60}\bget\b|\bdeals?\b.{0,45}\bdamage to each creature\b|\breturn all\b.{0,60}\b(?:creatures|nonland permanents)\b|\breturn target nonland permanent\b.{0,90}\boverload\b/,
  ),
  effect(
    "one sided board wipe|asymmetric wipe|one sided wrath",
    /\b(?:destroy|exile|return) all\b.{0,90}\b(?:dont control|opponents control)\b|\bdamage to each creature (?:your opponents control|you dont control)\b|\breturn target nonland permanent you dont control\b.{0,90}\boverload\b/,
  ),
  effect(
    "artifact wipe|mass artifact removal",
    /\b(?:destroy|exile) all artifacts\b|\bdestroy target artifact\b.{0,60}\boverload\b/,
  ),
  effect("enchantment wipe|mass enchantment removal", /\b(?:destroy|exile) all enchantments\b/),
  effect("mass land destruction|armageddon effect", /\bdestroy all lands\b/),
  effect(
    "edict|sacrifice removal|force sacrifice",
    /\b(?:target|each) (?:opponent|player) sacrifices\b.{0,65}\bcreatures?\b/,
  ),
  effect(
    "bounce|bounce spell|return to hand",
    /\breturn (?:target|all|each|up to)\b.{0,110}\b(?:owners?|their) hands?\b/,
  ),
  effect(
    "mass bounce|bounce all",
    /\breturn all\b.{0,110}\bhand|\breturn target nonland permanent\b.{0,90}\boverload\b/,
  ),
  effect(
    "tuck|shuffle removal",
    /\b(?:put|shuffles?) target (?:\w+ ){0,3}(?:creature|permanent|artifact|enchantment|spell)\b.{0,80}\blibrary\b|\bowner of target\b.{0,60}\b(?:puts|shuffles) it\b.{0,60}\blibrary\b/,
  ),
  effect(
    "counterspell|counter spell|counter magic|counters spells",
    /\bcounter target\b.{0,70}\bspell\b/,
  ),
  effect("hard counter|unconditional counter", /\bcounter target spell\b/, undefined, /\bunless\b/),
  effect("soft counter|tax counter", /\bcounter target\b.{0,100}\bunless\b/),
  effect("creature counter|counter creature spell", /\bcounter target creature spell\b/),
  effect("noncreature counter|negate effect", /\bcounter target noncreature spell\b/),
  effect(
    "stifle|counter ability|ability counter",
    /\bcounter target\b.{0,80}\b(?:activated|triggered) ability\b/,
  ),
  effect("uncounterable|cant be countered", /\bcant be countered\b/),
  effect(
    "burn|direct damage|damage spell",
    /\bdeals?\b.{0,70}\bdamage to (?:any target|target (?:player|opponent|creature)|each opponent)\b/,
  ),
  effect("pinger|ping|pinging", /\bdeals? 1 damage to (?:any|target|each|that)\b/),
  effect("fight|fight spell", /\bfights? (?:target|another|up to|a creature)\b/),
  effect("bite|one sided fight", /\b(?:deals?|deal) damage equal to (?:its|their) power to\b/),
  effect(
    "damage doubler|double damage",
    /\b(?:double|twice|triple|three times) that (?:much )?damage\b/,
  ),
  effect("damage prevention|prevent damage", /\bprevent\b.{0,90}\bdamage\b/),
  effect("fog|prevent combat damage", /\bprevent all combat damage\b/),
  effect("lifegain|life gain|gain life", /\byou gain\b.{0,40}\blife\b|\blifelink\b/),
  effect(
    "life drain|drain life|drain",
    /\b(?:loses?|lose)\b.{0,35}\blife\b.{0,80}\b(?:you gain|gain that much)\b|\bextort\b/,
  ),
  effect(
    "lifegain payoff|life gain payoff|soul sisters payoff",
    /\bwhenever you gain life\b|\bif you gained life\b/,
  ),
  effect("lifegain prevention|stop lifegain", /\bcant gain life\b/),
  effect("lifegain doubler|double life gain", /\bgain\b.{0,40}\b(?:twice|double) that much\b/),
  effect("life payment|pay life|life as resource", /\bpay\b.{0,45}\blife\b/),
  effect(
    "sac outlet|sacrifice outlet|sac engine",
    /\bsacrifice (?:a|another|an|any number of|one or more) (?:creature|artifact|permanent|land|token)\b/,
    /\b(?:creature|artifact|enchantment|land|planeswalker)\b/,
    /\b(?:unless|opponent|each player)\b/,
  ),
  effect(
    "free sac outlet|free sacrifice outlet",
    /(?:^|\b)sacrifice (?:a|another) creature\b/,
    /\b(?:creature|artifact|enchantment)\b/,
    /\b(?:t sacrifice|[1-9] sacrifice|unless|opponent|once each turn)\b/,
  ),
  effect(
    "aristocrats|death drain|blood artist effect",
    /\b(?:whenever|when)\b.{0,100}\b(?:dies|die|sacrifice)\b.{0,120}\b(?:loses?|lose|damage)\b/,
  ),
  effect(
    "death trigger|dies trigger|death payoff",
    /\b(?:whenever|when)\b.{0,100}\b(?:dies|die)\b/,
  ),
  effect("sacrifice payoff|sac payoff", /\bwhenever\b.{0,80}\bsacrifice\b/),
  effect(
    "sac fodder|sacrifice fodder|recursive creature",
    /\breturn\b.{0,100}\bfrom your graveyard to the battlefield\b|\bcreate\b.{0,65}\bcreature tokens?\b/,
    /\bcreature\b/,
  ),
  effect(
    "reanimation|reanimate|reanimator|revive",
    /\breturn\b.{0,120}\b(?:creature|permanent) cards?\b.{0,80}\bgraveyards?\b.{0,80}\bbattlefield\b|\bput target creature card from\b.{0,80}\bbattlefield\b/,
  ),
  effect(
    "mass reanimation|mass reanimate",
    /\breturn (?:all|any number)\b.{0,80}\b(?:creature|permanent) cards?\b.{0,100}\bbattlefield\b/,
  ),
  effect(
    "recursion|graveyard recursion|regrowth|recover",
    /\breturn\b.{0,120}\b(?:from|in) (?:your |a |target players? )?graveyard\b.{0,65}\b(?:hand|battlefield)\b/,
  ),
  effect(
    "spell recursion|instant recursion|sorcery recursion",
    /\breturn\b.{0,75}\b(?:instant|sorcery)\b.{0,100}\bgraveyard\b/,
  ),
  effect(
    "land recursion|lands from graveyard|crucible effect",
    /\b(?:play|return)\b.{0,70}\bland cards?\b.{0,100}\bgraveyard\b/,
  ),
  effect(
    "cast from graveyard|graveyard casting",
    /\b(?:cast|play)\b.{0,90}\bfrom your graveyard\b|\b(?:flashback|escape|retrace|aftermath|disturb)\b/,
  ),
  effect(
    "graveyard hate|grave hate|graveyard exile",
    /\bexile\b.{0,60}\b(?:from (?:a|an opponents|target players|each players|each opponents|that players|a single)|target players|target opponents|all|each opponents|each players) graveyards?\b|\bwould be put into (?:a|an opponents) graveyard\b.{0,80}\bexile\b/,
  ),
  effect(
    "self mill|mill yourself|fill graveyard",
    /\byou mill\b|\bmill (?:a|one|two|three|four|five|six|seven|x|that many|cards)\b|\bput the top\b.{0,90}\byour graveyard\b|\bdredge\b|\bsurveil\b/,
  ),
  effect("mill|milling|mill opponent", /\bmills?\b|\bput the top\b.{0,100}\bgraveyard\b/),
  effect(
    "discard|hand disruption|discard spell",
    /\b(?:target|each) (?:opponent|player)\b.{0,100}\bdiscards?\b|\btarget opponent reveals their hand\b/,
  ),
  effect("discard payoff|discard matters", /\bwhenever\b.{0,90}\bdiscards?\b/),
  effect("madness|discard casting", /\bmadness\b/),
  effect(
    "token maker|token generator|make tokens|tokens|token creation",
    /\bcreate\b.{0,100}\btokens?\b/,
  ),
  effect("creature tokens|make creature tokens", /\bcreate\b.{0,100}\bcreature tokens?\b/),
  effect(
    "token doubler|double tokens",
    /\btokens?\b.{0,110}\b(?:twice|three times) that many\b|\btokens? plus\b|\bfor each token you control\b.{0,40}\bcreate\b/,
  ),
  effect("populate|copy creature token", /\bpopulate\b/),
  effect("clue|investigate|clue tokens", /\binvestigate\b|\bcreate\b.{0,50}\bclue tokens?\b/),
  effect("food|food tokens|food maker", /\bcreate\b.{0,70}\bfood tokens?\b/),
  effect("blood token|blood tokens", /\bcreate\b.{0,70}\bblood tokens?\b/),
  effect(
    "blink|flicker|blink effect",
    /\bexile\b.{0,110}\b(?:creature|permanent)\b.{0,100}\breturn\b.{0,100}\bbattlefield\b/,
  ),
  effect(
    "etb|enters the battlefield|enter trigger|etb effect",
    /\bwhen\b.{0,85}\benters(?: the battlefield)?\b/,
  ),
  effect("etb payoff|enter payoff", /\bwhenever\b.{0,100}\benters?(?: the battlefield)?\b/),
  effect(
    "etb doubler|double etb|double triggers|trigger doubler",
    /\btrigger\b.{0,100}\b(?:additional time|twice)\b/,
  ),
  effect(
    "clone|clones|copy creature",
    /\b(?:as|thats|becomes?|is) a copy of\b.{0,70}\bcreature\b|\bcopy of (?:any|a|target|that|this) creature\b/,
  ),
  effect(
    "copy spell|spell copy|spell copier|copy spells",
    /\bcopy\b.{0,75}\b(?:instant|sorcery|spell)\b/,
  ),
  effect(
    "copy permanent|permanent copy",
    /\bcopy of\b.{0,75}\b(?:permanent|artifact|enchantment)\b/,
  ),
  effect(
    "steal|theft|steal creature|gain control",
    /\bgain control of\b|\byou control enchanted\b/,
  ),
  effect(
    "threaten|temporary theft|act of treason effect",
    /\bgain control of\b.{0,100}\buntil end of turn\b/,
  ),
  effect("goad|force attack|forced combat", /\bgoad\b|\battacks? each combat if able\b/),
  effect(
    "protection|protect creature|protection spell",
    /\b(?:hexproof|indestructible|shroud|protection from|phase out|phases? out)\b/,
  ),
  effect("hexproof|grant hexproof", /\bhexproof\b/),
  effect("indestructible|grant indestructible", /\bindestructible\b/),
  effect("phasing|phase out", /\bphasing\b|\bphases? out\b/),
  effect("regeneration|regenerate", /\bregenerate (?:target|this|it|each|all|that)\b/),
  effect(
    "combat trick|pump spell|pump",
    /\b(?:target|each|all)\b.{0,65}\b(?:gets?|gains?)\b.{0,65}\buntil end of turn\b/,
    /\b(?:instant|sorcery)\b/,
  ),
  effect("anthem|team pump|buff team", /\b(?:creatures|tokens) you control get\b/),
  effect(
    "lord|tribal lord|tribal anthem",
    /\bother\b.{0,60}\b(?:you control )?get 1 1\b/,
    /\bcreature\b/,
  ),
  effect(
    "haste enabler|grant haste|team haste",
    /\b(?:creatures|creature)\b.{0,70}\b(?:have|has|gain|gains) haste\b/,
  ),
  effect(
    "evasion|unblockable|cant be blocked",
    /\bcant be blocked\b|\b(?:flying|menace|fear|intimidate|shadow|horsemanship)\b/,
  ),
  effect("trample|grant trample", /\btrample\b/),
  effect("flying|flyers|fliers", /\bflying\b/),
  effect("haste", /\bhaste\b/),
  effect("vigilance", /\bvigilance\b/),
  effect("lifelink", /\blifelink\b/),
  effect("deathtouch", /\bdeathtouch\b/),
  effect("double strike", /\bdouble strike\b/),
  effect("first strike", /\bfirst strike\b/),
  effect("menace", /\bmenace\b/),
  effect("reach", /\breach\b/),
  effect("proliferate|proliferation", /\bproliferate\b/),
  effect(
    "counter doubler|double counters|counters doubler",
    /\bcounters?\b.{0,130}\b(?:twice|three times|double) that many\b|\bthat many plus one\b.{0,60}\bcounters?\b|\bdouble the number of\b.{0,60}\bcounters\b/,
  ),
  effect(
    "plus one counters|1 1 counters|+1/+1 counters",
    /\b(?:put|distribute|enters with)\b.{0,70}\b1 1 counters?\b/,
  ),
  effect("counter removal|remove counters", /\bremove\b.{0,70}\bcounters? from\b/),
  effect("counter transfer|move counters", /\bmove\b.{0,90}\bcounters?\b/),
  effect("poison|infect|toxic", /\b(?:poison counters?|infect|toxic)\b/),
  effect("energy|energy counters", /\benergy\b|\byou get e\b|\bpay e\b/),
  effect("experience counters|experience", /\bexperience counters?\b/),
  effect(
    "extra turn|extra turns|take extra turn",
    /\b(?:take|takes|gets?)\b.{0,45}\bextra turns?\b/,
  ),
  effect("extra combat|additional combat|extra combats", /\badditional combat phase\b/),
  effect(
    "combat damage payoff|combat damage trigger",
    /\bwhenever\b.{0,110}\bdeals? combat damage\b/,
  ),
  effect("attack trigger|attack payoff", /\bwhenever\b.{0,100}\battacks?\b/),
  effect("landfall|landfall payoff", /\blandfall\b|\bwhenever a land\b.{0,70}\benters\b/),
  effect(
    "spellslinger|spellcast payoff|cast trigger",
    /\bwhenever you cast\b.{0,75}\b(?:instant|sorcery|noncreature|spell)\b|\b(?:magecraft|prowess)\b/,
  ),
  effect("storm|storm payoff", /\bstorm\b|\bfor each spell\b.{0,65}\bcast\b/),
  effect(
    "cost reduction|cost reducer|discount",
    /\b(?:spells|abilities)\b.{0,100}\bcost\b.{0,65}\bless\b/,
  ),
  effect(
    "free casting|cast for free|cheat mana",
    /\bwithout paying (?:its|their|that spells?|the) mana cost\b/,
  ),
  effect(
    "cheat creature|cheat into play",
    /\bput\b.{0,100}\bcreature card\b.{0,65}\b(?:hand|library)\b.{0,65}\bbattlefield\b/,
  ),
  effect("cascade|discover", /\b(?:cascade|discover)\b/),
  effect(
    "flash enabler|give flash|cast at instant speed",
    /\b(?:cast|play)\b.{0,100}\b(?:as though|any time)\b.{0,50}\bflash\b|\bspells\b.{0,45}\bhave flash\b/,
  ),
  effect("flash", /\bflash\b/),
  effect("untap|untapper|untap creature", /\buntap\b/),
  effect("tap down|tapper|tap creature", /\btap (?:target|all|up to)\b.{0,60}\bcreatures?\b/),
  effect(
    "stun|stun counters|freeze",
    /\bstun counters?\b|\b(?:doesnt|dont) untap during (?:its|their|that)\b/,
  ),
  effect(
    "stax|tax|tax effect|taxing",
    /\b(?:spells|abilities)\b.{0,100}\bcost\b.{0,50}\bmore\b|\bcant (?:cast|activate|untap|draw)|\bno more than one spell\b|\bonly one spell\b/,
  ),
  effect("rule of law|spell limit", /\b(?:more than one spell|only one spell)\b/),
  effect("silence|stop casting|cant cast spells", /\b(?:cant cast|cast spells only)\b/),
  effect(
    "ability suppression|stop activated abilities|null rod effect",
    /\bactivated abilities\b.{0,100}\bcant be activated\b/,
  ),
  effect(
    "draw hate|limit draws|draw punishment",
    /\bcant draw\b|\b(?:opponents?|player|players) (?:would )?draws?\b.{0,90}\b(?:damage|loses?|instead|except)\b/,
  ),
  effect(
    "pillowfort|attack tax|ghostly prison effect",
    /\bcant attack you\b|\battacks? you\b.{0,90}\b(?:pays?|damage|loses?)\b/,
  ),
  effect("monarch|become the monarch", /\bmonarch\b/),
  effect("initiative|take the initiative", /\binitiative\b/),
  effect("dungeon|venture", /\b(?:dungeon|venture)\b/),
  effect(
    "win condition|alternate win|win the game",
    /\byou win the game\b|\bopponent loses the game\b/,
  ),
  effect("cant lose|platinum angel effect", /\byou cant lose the game\b/),
  effect("group hug|help everyone", /\beach player\b.{0,70}\b(?:draws|may draw|may put|adds)\b/),
  effect("cycling|cycle", /\b(?:cycling|landcycling|typecycling|basic landcycling)\b/),
  effect("flashback", /\bflashback\b/),
  effect("dredge", /\bdredge\b/),
  effect("delve", /\bdelve\b/),
  effect("convoke", /\bconvoke\b/),
  effect("affinity", /\baffinity\b/),
  effect("modular", /\bmodular\b/),
  effect("persist", /\bpersist\b/),
  effect("undying", /\bundying\b/),
  effect("ninjutsu", /\bninjutsu\b/),
  effect(
    "equipment support|equipment matters|equip support",
    /\b(?:equipment|equip costs|equipped creature)\b/,
  ),
  effect(
    "aura support|enchantress|enchantment payoff",
    /\bwhenever\b.{0,110}\b(?:enchantment|aura)\b.{0,110}\b(?:draw|counter|token|life)\b/,
  ),
  effect(
    "artifact payoff|artifact matters",
    /\bwhenever\b.{0,90}\bartifacts?\b|\bfor each artifact\b|\bartifact spells\b.{0,50}\bless\b/,
  ),
  effect(
    "tribal support|kindred support|choose creature type",
    /\b(?:choose a creature type|of the chosen type|share a creature type)\b/,
  ),
  effect("saga support|saga matters", /\bsagas?\b/),
  effect("planeswalker support|superfriends|loyalty", /\b(?:loyalty|planeswalkers you control)\b/),
  effect("creature land|manland|animated land", /\bbecomes?\b.{0,90}\bcreature\b/, /\bland\b/),
  effect(
    "utility land|nonmana land ability",
    /\b(?:destroy|exile|draw|create|sacrifice|return|becomes|scry|surveil)\b/,
    /\bland\b/,
  ),
]

type EffectCard = Pick<MagicDatasetCard, "textKey" | "typeLine">

export function cardEffectPhrase(card: EffectCard, id: string) {
  const entry = CARD_EFFECTS.find((each) => each.id === id)
  const text = card.textKey ?? ""
  if (!entry || (entry.type && !entry.type.test((card.typeLine ?? "").toLowerCase()))) return
  if (entry.exclude?.test(text)) return
  return entry.text.exec(text)?.[0]
}

/** why: testing every effect on every card takes seconds on a phone, so the weekly file ships each effect's cards. */
export function cardEffectIndex(cards: readonly MagicDatasetCard[]): Record<string, string> {
  return Object.fromEntries(
    CARD_EFFECTS.map(({ id }) => [
      id,
      encodeCardList(
        cards.flatMap((card, index) => (cardEffectPhrase(card, id) === undefined ? [] : [index])),
      ),
    ]),
  )
}

const ALIASES = CARD_EFFECTS.flatMap(({ id, aliases }) =>
  aliases.map((alias) => ({ id, words: textSearchKey(alias).split(" ") })),
).sort((a, b) => b.words.length - a.words.length)
const MIN_PARTIAL_WORD = 3

export function namedEffects(words: readonly string[]) {
  const taken = new Set<number>()
  const effects = new Set<string>()
  const last = words.length - 1
  for (const unfinished of [false, true])
    for (const { id, words: alias } of ALIASES) {
      const from = unfinished ? words.length - alias.length : 0
      if (unfinished && alias.length === 1 && words[last].length < MIN_PARTIAL_WORD) continue
      for (let start = Math.max(0, from); start + alias.length <= words.length; start++) {
        const named = alias.every(
          (word, at) =>
            !taken.has(start + at) &&
            (word === words[start + at] ||
              (unfinished && start + at === last && word.startsWith(words[last]))),
        )
        if (!named) continue
        effects.add(id)
        for (let at = 0; at < alias.length; at++) taken.add(start + at)
      }
    }
  return { effects: [...effects], rest: words.filter((_, at) => !taken.has(at)) }
}
