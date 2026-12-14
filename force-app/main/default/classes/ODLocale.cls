/**
 * Per-request locale and language for the merge engine (see contracts.md, Locale and language).
 * Apex formats dates and numbers only in the running user's locale, so a requested locale is
 * formatted from the tables below: separators, short date and time patterns, currency symbol
 * position, and month and day names per language, with overrides for common regions.
 */
public with sharing class ODLocale {
  private static final String NBSP = '\u00A0';
  private static final Pattern CODE_PATTERN = Pattern.compile(
    '^([A-Za-z]{2,3})(?:[_-]([A-Za-z]{2}|[0-9]{3}))?(?:[_-][A-Za-z0-9]{1,8})*$'
  );
  private static final String LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

  /** Language aliases for the format tables. */
  private static final Map<String, String> ALIASES = new Map<String, String>{
    'nb' => 'no',
    'nn' => 'no'
  };

  // decimal | group | short date | time | date-time separator | currency position
  // Currency position: before ($1.00), beforeSpace (€ 1,00), after (1,00 €).
  private static final Map<String, String> FORMAT_SPECS = new Map<String, String>{
    'en' => '.|,|M/d/yyyy|h:mm a|, |before',
    'en_GB' => '.|,|dd/MM/yyyy|HH:mm|, |before',
    'en_IE' => '.|,|dd/MM/yyyy|HH:mm|, |before',
    'en_AU' => '.|,|d/MM/yyyy|h:mm a|, |before',
    'en_NZ' => '.|,|d/MM/yyyy|h:mm a|, |before',
    'en_CA' => '.|,|yyyy-MM-dd|h:mm a|, |before',
    'en_IN' => '.|,|d/M/yyyy|h:mm a|, |before',
    'en_SG' => '.|,|d/M/yyyy|h:mm a|, |before',
    'en_ZA' => '.|,|yyyy/MM/dd|HH:mm|, |before',
    'de' => ',|.|dd.MM.yyyy|HH:mm|, |after',
    'de_AT' => ',|' +
    NBSP +
    '|dd.MM.yyyy|HH:mm|, |beforeSpace',
    'de_CH' => '.|\u2019|dd.MM.yyyy|HH:mm|, |beforeSpace',
    'fr' => ',|' +
    NBSP +
    '|dd/MM/yyyy|HH:mm| |after',
    'fr_CA' => ',|' +
    NBSP +
    '|yyyy-MM-dd|HH:mm| |after',
    'fr_CH' => ',|' +
    NBSP +
    '|dd.MM.yyyy|HH:mm| |after',
    'es' => ',|.|dd/MM/yyyy|H:mm|, |after',
    'es_MX' => '.|,|dd/MM/yyyy|H:mm|, |before',
    'es_US' => '.|,|M/d/yyyy|h:mm a|, |before',
    'it' => ',|.|dd/MM/yyyy|HH:mm|, |after',
    'it_CH' => '.|\u2019|dd.MM.yyyy|HH:mm|, |beforeSpace',
    'nl' => ',|.|dd-MM-yyyy|HH:mm| |beforeSpace',
    'nl_BE' => ',|.|d/MM/yyyy|HH:mm| |after',
    'pt' => ',|.|dd/MM/yyyy|HH:mm| |beforeSpace',
    'pt_PT' => ',|' +
    NBSP +
    '|dd/MM/yyyy|HH:mm|, |after',
    'sv' => ',|' +
    NBSP +
    '|yyyy-MM-dd|HH:mm| |after',
    'da' => ',|.|dd.MM.yyyy|HH.mm| |after',
    'no' => ',|' +
    NBSP +
    '|dd.MM.yyyy|HH:mm|, |after',
    'fi' => ',|' +
    NBSP +
    '|d.M.yyyy|H.mm| |after',
    'pl' => ',|' +
    NBSP +
    '|dd.MM.yyyy|HH:mm|, |after',
    'ja' => '.|,|yyyy/MM/dd|H:mm| |before',
    'zh' => '.|,|yyyy/M/d|HH:mm| |before'
  };

  // months ; short months ; days (Monday first) ; short days ; AM,PM
  private static final Map<String, String> NAMES = new Map<String, String>{
    'en' => 'January,February,March,April,May,June,July,August,September,October,November,December;' +
    'Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec;' +
    'Monday,Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday;' +
    'Mon,Tue,Wed,Thu,Fri,Sat,Sun;AM,PM',
    'de' => 'Januar,Februar,März,April,Mai,Juni,Juli,August,September,Oktober,November,Dezember;' +
    'Jan.,Feb.,März,Apr.,Mai,Juni,Juli,Aug.,Sept.,Okt.,Nov.,Dez.;' +
    'Montag,Dienstag,Mittwoch,Donnerstag,Freitag,Samstag,Sonntag;' +
    'Mo.,Di.,Mi.,Do.,Fr.,Sa.,So.;AM,PM',
    'fr' => 'janvier,février,mars,avril,mai,juin,juillet,août,septembre,octobre,novembre,décembre;' +
    'janv.,févr.,mars,avr.,mai,juin,juil.,août,sept.,oct.,nov.,déc.;' +
    'lundi,mardi,mercredi,jeudi,vendredi,samedi,dimanche;' +
    'lun.,mar.,mer.,jeu.,ven.,sam.,dim.;AM,PM',
    'es' => 'enero,febrero,marzo,abril,mayo,junio,julio,agosto,septiembre,octubre,noviembre,diciembre;' +
    'ene,feb,mar,abr,may,jun,jul,ago,sept,oct,nov,dic;' +
    'lunes,martes,miércoles,jueves,viernes,sábado,domingo;' +
    'lun,mar,mié,jue,vie,sáb,dom;a. m.,p. m.',
    'it' => 'gennaio,febbraio,marzo,aprile,maggio,giugno,luglio,agosto,settembre,ottobre,novembre,dicembre;' +
    'gen,feb,mar,apr,mag,giu,lug,ago,set,ott,nov,dic;' +
    'lunedì,martedì,mercoledì,giovedì,venerdì,sabato,domenica;' +
    'lun,mar,mer,gio,ven,sab,dom;AM,PM',
    'nl' => 'januari,februari,maart,april,mei,juni,juli,augustus,september,oktober,november,december;' +
    'jan,feb,mrt,apr,mei,jun,jul,aug,sep,okt,nov,dec;' +
    'maandag,dinsdag,woensdag,donderdag,vrijdag,zaterdag,zondag;' +
    'ma,di,wo,do,vr,za,zo;a.m.,p.m.',
    'pt' => 'janeiro,fevereiro,março,abril,maio,junho,julho,agosto,setembro,outubro,novembro,dezembro;' +
    'jan,fev,mar,abr,mai,jun,jul,ago,set,out,nov,dez;' +
    'segunda-feira,terça-feira,quarta-feira,quinta-feira,sexta-feira,sábado,domingo;' +
    'seg,ter,qua,qui,sex,sáb,dom;AM,PM',
    'sv' => 'januari,februari,mars,april,maj,juni,juli,augusti,september,oktober,november,december;' +
    'jan.,feb.,mars,apr.,maj,juni,juli,aug.,sep.,okt.,nov.,dec.;' +
    'måndag,tisdag,onsdag,torsdag,fredag,lördag,söndag;' +
    'mån,tis,ons,tors,fre,lör,sön;fm,em',
    'da' => 'januar,februar,marts,april,maj,juni,juli,august,september,oktober,november,december;' +
    'jan.,feb.,mar.,apr.,maj,jun.,jul.,aug.,sep.,okt.,nov.,dec.;' +
    'mandag,tirsdag,onsdag,torsdag,fredag,lørdag,søndag;' +
    'man.,tirs.,ons.,tors.,fre.,lør.,søn.;AM,PM',
    'no' => 'januar,februar,mars,april,mai,juni,juli,august,september,oktober,november,desember;' +
    'jan.,feb.,mar.,apr.,mai,jun.,jul.,aug.,sep.,okt.,nov.,des.;' +
    'mandag,tirsdag,onsdag,torsdag,fredag,lørdag,søndag;' +
    'man.,tir.,ons.,tor.,fre.,lør.,søn.;a.m.,p.m.',
    'fi' => 'tammikuuta,helmikuuta,maaliskuuta,huhtikuuta,toukokuuta,kesäkuuta,heinäkuuta,elokuuta,syyskuuta,lokakuuta,marraskuuta,joulukuuta;' +
    'tammik.,helmik.,maalisk.,huhtik.,toukok.,kesäk.,heinäk.,elok.,syysk.,lokak.,marrask.,jouluk.;' +
    'maanantai,tiistai,keskiviikko,torstai,perjantai,lauantai,sunnuntai;' +
    'ma,ti,ke,to,pe,la,su;ap.,ip.',
    'pl' => 'stycznia,lutego,marca,kwietnia,maja,czerwca,lipca,sierpnia,września,października,listopada,grudnia;' +
    'sty,lut,mar,kwi,maj,cze,lip,sie,wrz,paź,lis,gru;' +
    'poniedziałek,wtorek,środa,czwartek,piątek,sobota,niedziela;' +
    'pon.,wt.,śr.,czw.,pt.,sob.,niedz.;AM,PM',
    'ja' => '1月,2月,3月,4月,5月,6月,7月,8月,9月,10月,11月,12月;' +
    '1月,2月,3月,4月,5月,6月,7月,8月,9月,10月,11月,12月;' +
    '月曜日,火曜日,水曜日,木曜日,金曜日,土曜日,日曜日;' +
    '月,火,水,木,金,土,日;午前,午後',
    'zh' => '一月,二月,三月,四月,五月,六月,七月,八月,九月,十月,十一月,十二月;' +
    '1月,2月,3月,4月,5月,6月,7月,8月,9月,10月,11月,12月;' +
    '星期一,星期二,星期三,星期四,星期五,星期六,星期日;' +
    '周一,周二,周三,周四,周五,周六,周日;上午,下午'
  };

  /** Normalised locale: de_DE, or de for a language-only code. */
  public String code { get; private set; }
  /** Lowercase language code for {{$Language}}: de. */
  public String language { get; private set; }
  /** False when no locale was requested: Apex formats in the running user's locale. */
  public Boolean formats { get; private set; }

  private String decimalSep;
  private String groupSep;
  private String datePattern;
  private String timePattern;
  private String dateTimeSep;
  private String currencyPosition;
  private List<String> months;
  private List<String> monthsShort;
  private List<String> days;
  private List<String> daysShort;
  private String am;
  private String pm;

  private ODLocale() {
    this.formats = false;
  }

  // ------------------------------------------------------------------ resolving

  /**
   * The locale and language for a request. Both blank: null (the running user's locale, as
   * before). Throws ODException for a malformed or unsupported locale or a malformed language.
   */
  public static ODLocale resolve(String locale, String language) {
    if (String.isBlank(locale) && String.isBlank(language)) {
      return null;
    }
    ODLocale l = new ODLocale();
    if (String.isBlank(locale)) {
      l.code = UserInfo.getLocale();
    } else {
      List<String> parts = parse(locale);
      if (parts == null) {
        throw new ODException(
          'Locale "' +
            locale.trim() +
            '" is not valid. Use a code such as en_US or de_DE.'
        );
      }
      l.code = parts[1] == null ? parts[0] : parts[0] + '_' + parts[1];
      l.loadFormats(parts[0], parts[1], locale.trim());
    }
    if (String.isNotBlank(language)) {
      List<String> parts = parse(language);
      if (parts == null) {
        throw new ODException(
          'Language "' +
            language.trim() +
            '" is not valid. Use a code such as en or de.'
        );
      }
      l.language = parts[0];
    } else {
      l.language = languageOf(l.code);
    }
    return l;
  }

  /** The lowercase language part of a locale or language code (en_US → en); null when malformed. */
  public static String languageOf(String code) {
    List<String> parts = String.isBlank(code) ? null : parse(code);
    return parts == null ? null : parts[0];
  }

  /** The running user's locale, for {{$Locale}} when no locale was requested. */
  public static String userLocale() {
    return UserInfo.getLocale();
  }

  /** The running user's language, for {{$Language}} when no language was requested. */
  public static String userLanguage() {
    return languageOf(UserInfo.getLanguage());
  }

  /** Languages with format tables, sorted. */
  public static List<String> supportedLanguages() {
    List<String> langs = new List<String>();
    for (String k : FORMAT_SPECS.keySet()) {
      if (!k.contains('_')) {
        langs.add(k);
      }
    }
    langs.sort();
    return langs;
  }

  /** Grouping key: requests with the same key merge together. */
  public String key() {
    return code + '|' + language + '|' + formats;
  }

  // [language, REGION or null]
  private static List<String> parse(String raw) {
    Matcher m = CODE_PATTERN.matcher(raw.trim());
    if (!m.matches()) {
      return null;
    }
    String region = m.group(2);
    return new List<String>{
      m.group(1).toLowerCase(),
      region == null ? null : region.toUpperCase()
    };
  }

  private void loadFormats(String lang, String region, String raw) {
    String base = ALIASES.containsKey(lang) ? ALIASES.get(lang) : lang;
    String spec = region == null ? null : FORMAT_SPECS.get(base + '_' + region);
    if (spec == null) {
      spec = FORMAT_SPECS.get(base);
    }
    if (spec == null) {
      throw new ODException(
        'Locale "' +
          raw +
          '" is not supported. Supported languages: ' +
          String.join(supportedLanguages(), ', ') +
          '.'
      );
    }
    List<String> f = spec.split('\\|');
    decimalSep = f[0];
    groupSep = f[1];
    datePattern = f[2];
    timePattern = f[3];
    dateTimeSep = f[4];
    currencyPosition = f[5];
    List<String> n = NAMES.get(base).split(';');
    months = n[0].split(',');
    monthsShort = n[1].split(',');
    days = n[2].split(',');
    daysShort = n[3].split(',');
    am = n[4].split(',')[0];
    pm = n[4].split(',')[1];
    formats = true;
  }

  // ------------------------------------------------------------------ numbers

  /** Like Decimal.format(): at most 3 decimals, trailing zeros dropped, grouped. */
  public String number(Decimal d) {
    if (d == null) {
      return '';
    }
    Decimal r = d.scale() > 3
      ? d.setScale(3, System.RoundingMode.HALF_EVEN)
      : d;
    return compose(r, true);
  }

  /** Fixed decimals (HALF_UP), grouped. */
  public String fixed(Decimal d, Integer scale) {
    if (d == null) {
      return '';
    }
    Integer sc = scale == null || scale < 0 ? 0 : scale;
    return compose(d.setScale(sc, System.RoundingMode.HALF_UP), false);
  }

  private String compose(Decimal r, Boolean stripZeros) {
    String plain = r.abs().toPlainString();
    String whole = plain.substringBefore('.');
    String frac = plain.contains('.') ? plain.substringAfter('.') : '';
    while (stripZeros && frac.endsWith('0')) {
      frac = frac.removeEnd('0');
    }
    String s = grouped(whole) + (frac == '' ? '' : decimalSep + frac);
    return r < 0 ? '-' + s : s;
  }

  private String grouped(String whole) {
    Integer len = whole.length();
    if (len <= 3) {
      return whole;
    }
    Integer first = Math.mod(len, 3) == 0 ? 3 : Math.mod(len, 3);
    List<String> parts = new List<String>{ whole.left(first) };
    for (Integer i = first; i < len; i += 3) {
      parts.add(whole.substring(i, i + 3));
    }
    return String.join(parts, groupSep);
  }

  /** Places a currency symbol next to a formatted amount. */
  public String placeSymbol(String amount, String symbol) {
    if (currencyPosition == 'after') {
      return amount + ' ' + symbol.trim();
    }
    if (currencyPosition == 'beforeSpace') {
      return symbol.trim() + ' ' + amount;
    }
    return symbol + amount;
  }

  // ------------------------------------------------------------------ dates

  /**
   * A Date or Datetime with a SimpleDateFormat-style pattern; blank pattern = the short date (and
   * time). Name tokens use this locale; the rest is Apex formatting in the user's time zone.
   */
  public String formatDate(Object val, String pattern) {
    if (val == null) {
      return '';
    }
    Datetime dt;
    Boolean isDate = val instanceof Date;
    if (isDate) {
      dt = Datetime.newInstance((Date) val, Time.newInstance(0, 0, 0, 0));
    } else if (val instanceof Datetime) {
      dt = (Datetime) val;
    } else {
      return String.valueOf(val);
    }
    String p = String.isNotBlank(pattern)
      ? pattern
      : (isDate ? datePattern : datePattern + dateTimeSep + timePattern);
    return dt.format(localise(dt, p));
  }

  /** Replaces month, day and AM/PM name tokens with quoted names in this locale. */
  private String localise(Datetime dt, String p) {
    List<String> out = new List<String>();
    Integer n = p.length();
    Integer i = 0;
    while (i < n) {
      String c = p.substring(i, i + 1);
      if (c.equals('\'')) {
        // Quoted text (with '' for a quote) passes through unchanged.
        Integer j = i + 1;
        while (j < n) {
          if (p.substring(j, j + 1).equals('\'')) {
            if (j + 1 < n && p.substring(j + 1, j + 2).equals('\'')) {
              j += 2;
              continue;
            }
            break;
          }
          j++;
        }
        Integer endAt = Math.min(j + 1, n);
        out.add(p.substring(i, endAt));
        i = endAt;
        continue;
      }
      if (!LETTERS.contains(c)) {
        out.add(c);
        i++;
        continue;
      }
      Integer j = i;
      while (j < n && p.substring(j, j + 1).equals(c)) {
        j++;
      }
      String run = p.substring(i, j);
      Integer count = j - i;
      String name;
      if ((c.equals('M') || c.equals('L')) && count >= 3) {
        Integer m = Integer.valueOf(dt.format('M')) - 1;
        name = count >= 4 ? months[m] : monthsShort[m];
      } else if (c.equals('E')) {
        Integer d = Integer.valueOf(dt.format('u')) - 1;
        name = count >= 4 ? days[d] : daysShort[d];
      } else if (c.equals('a')) {
        name = Integer.valueOf(dt.format('H')) < 12 ? am : pm;
      }
      out.add(name == null ? run : quote(name));
      i = j;
    }
    return String.join(out, '');
  }

  private static String quote(String s) {
    return '\'' + s.replace('\'', '\'\'') + '\'';
  }
}
