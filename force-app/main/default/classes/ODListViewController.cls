/**
 * Extension for the ODListViewGenerate<Object> Visualforce pages behind the Generate Documents
 * list button. Reads the records selected in the list view and gives the URL of odBulkGenerate,
 * which the page opens (see the ODListViewRedirect component).
 */
public with sharing class ODListViewController {
  public static final String COMPONENT = 'odBulkGenerate';

  public String objectApiName { get; private set; }
  public Integer recordCount { get; private set; }
  /** Blank when there is nothing to open; message then says why. */
  public String targetUrl { get; private set; }
  public String message { get; private set; }
  /** The object's list view, for the way back. */
  public String listUrl { get; private set; }

  public ODListViewController(ApexPages.StandardSetController controller) {
    objectApiName = String.valueOf(controller.getRecord().getSObjectType());
    listUrl = '/lightning/o/' + objectApiName + '/list';
    List<String> ids = new List<String>();
    for (SObject s : controller.getSelected()) {
      if (s.Id != null) {
        ids.add(String.valueOf(s.Id));
      }
    }
    recordCount = ids.size();
    if (ids.isEmpty()) {
      message = 'Select at least one record in the list view, then press Generate Documents.';
      return;
    }
    if (ids.size() > ODGenerateController.MAX_BATCH_RECORDS) {
      message =
        'Select at most ' +
        ODGenerateController.MAX_BATCH_RECORDS.format() +
        ' records at a time. You selected ' +
        ids.size().format() +
        '.';
      return;
    }
    String filterId = filterId(controller);
    targetUrl =
      '/lightning/cmp/' +
      componentName() +
      '?c__objectApiName=' +
      EncodingUtil.urlEncode(objectApiName, 'UTF-8') +
      '&c__recordIds=' +
      String.join(ids, ',') +
      (String.isBlank(filterId)
        ? ''
        : '&c__filterName=' + EncodingUtil.urlEncode(filterId, 'UTF-8'));
    if (String.isNotBlank(filterId)) {
      listUrl += '?filterName=' + EncodingUtil.urlEncode(filterId, 'UTF-8');
    }
  }

  /** c__odBulkGenerate, or <namespace>__odBulkGenerate in a namespaced package. */
  @TestVisible
  private static String componentName() {
    String cls = ODListViewController.class.getName();
    String ns = cls.contains('.') ? cls.substringBefore('.') : 'c';
    return ns + '__' + COMPONENT;
  }

  private static String filterId(ApexPages.StandardSetController controller) {
    try {
      return controller.getFilterId();
    } catch (Exception e) {
      return null;
    }
  }
}
