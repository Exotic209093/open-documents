/**
 * Org branding for templates ({{$Brand.*}}). Precedence, per value:
 * 1. Document_Settings__mdt.Default overrides (Brand_Primary_Color__c, Brand_Logo_Url__c, Brand_Company_Name__c).
 * 2. The org's custom Lightning theme (BrandingSet + BrandingSetProperty).
 * 3. Organization name and SLDS defaults (#0176d3, text #181818).
 * The UI never uses this class; it inherits the theme through SLDS.
 */
public with sharing class ODBranding {
  public static final String DEFAULT_PRIMARY = '#0176d3';
  public static final String DEFAULT_TEXT = '#181818';

  private static Brand cached;

  /** Theme properties by BrandingSetProperty.PropertyName; set in tests (orgs often have no theme). */
  @TestVisible
  private static Map<String, String> themeOverride;

  /** Resolved brand values. */
  public class Brand {
    @AuraEnabled
    public String primaryColor;
    @AuraEnabled
    public String textColor;
    @AuraEnabled
    public String logoUrl;
    @AuraEnabled
    public String companyName;
    /** Where the primary colour came from: settings, theme or default. */
    @AuraEnabled
    public String source;

    public Map<String, Object> toMap() {
      return new Map<String, Object>{
        'primarycolor' => primaryColor,
        'textcolor' => textColor,
        'logourl' => logoUrl,
        'companyname' => companyName,
        'source' => source
      };
    }
  }

  public static Brand get() {
    if (cached != null) {
      return cached;
    }
    Brand b = new Brand();
    b.textColor = DEFAULT_TEXT;
    Document_Settings__mdt s = ODSettings.get();
    Map<String, String> theme = themeProperties();

    if (String.isNotBlank(s.Brand_Primary_Color__c)) {
      b.primaryColor = s.Brand_Primary_Color__c.trim();
      b.source = 'settings';
    } else if (
      String.isNotBlank(
        pick(theme, new List<String>{ 'BRAND_COLOR', 'PRIMARY' })
      )
    ) {
      b.primaryColor = pick(
        theme,
        new List<String>{ 'BRAND_COLOR', 'PRIMARY' }
      );
      b.source = 'theme';
    } else {
      b.primaryColor = DEFAULT_PRIMARY;
      b.source = 'default';
    }

    if (String.isNotBlank(s.Brand_Logo_Url__c)) {
      b.logoUrl = s.Brand_Logo_Url__c.trim();
    } else {
      b.logoUrl = pick(theme, new List<String>{ 'LOGO', 'BRAND_IMAGE' });
    }

    b.companyName = String.isNotBlank(s.Brand_Company_Name__c)
      ? s.Brand_Company_Name__c.trim()
      : UserInfo.getOrganizationName();
    cached = b;
    return b;
  }

  @TestVisible
  private static void reset() {
    cached = null;
  }

  /** First property whose name contains one of `hints` (case-insensitive), in hint order. */
  private static String pick(Map<String, String> props, List<String> hints) {
    for (String h : hints) {
      for (String name : props.keySet()) {
        if (
          name.toUpperCase().contains(h) && String.isNotBlank(props.get(name))
        ) {
          return props.get(name);
        }
      }
    }
    return null;
  }

  /**
   * Properties of the org's custom theme. Salesforce doesn't expose which theme is active
   * through SOQL, so this uses the most recently changed custom theme with a branding set.
   * Returns an empty map when the org has no custom theme or the user can't read it.
   */
  private static Map<String, String> themeProperties() {
    if (themeOverride != null) {
      return themeOverride;
    }
    try {
      List<LightningExperienceTheme> themes = [
        SELECT DefaultBrandingSetId
        FROM LightningExperienceTheme
        WHERE DefaultBrandingSetId != NULL AND NamespacePrefix = NULL
        WITH USER_MODE
        ORDER BY LastModifiedDate DESC
        LIMIT 1
      ];
      if (themes.isEmpty()) {
        return new Map<String, String>();
      }
      Id setId = themes[0].DefaultBrandingSetId;
      return toProperties(
        [
          SELECT PropertyName, PropertyValue
          FROM BrandingSetProperty
          WHERE BrandingSetId = :setId
          WITH USER_MODE
        ]
      );
    } catch (Exception e) {
      return new Map<String, String>();
    }
  }

  @TestVisible
  private static Map<String, String> toProperties(
    List<BrandingSetProperty> rows
  ) {
    Map<String, String> props = new Map<String, String>();
    for (BrandingSetProperty p : rows) {
      props.put(p.PropertyName, p.PropertyValue);
    }
    return props;
  }
}
