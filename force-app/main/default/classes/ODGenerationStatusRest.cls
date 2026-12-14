/**
 * REST API: GET /services/apexrest/opendocs/v1/generations/{generationId}
 * Reads one Document_Generation__c in user mode, for clients that got a generationId from
 * POST /opendocs/v1/generate (for example a 202 Queued response) and want its status and file.
 * Response 200: { generationId, status, renderer, durationMs, contentDocumentId, contentVersionId,
 * downloadUrl, error, emailedTo, emailedAt }, every key present. 400 when the last segment is not
 * a generation Id; 404 when the row does not exist or the caller can't see it.
 */
@RestResource(urlMapping='/opendocs/v1/generations/*')
global with sharing class ODGenerationStatusRest {
  public static final String ERR_GENERATION_NOT_FOUND = 'GENERATION_NOT_FOUND';

  /** The response body for a generation. */
  public class Generation {
    public Id generationId;
    public String status;
    public String renderer;
    public Integer durationMs;
    public Id contentDocumentId;
    public Id contentVersionId;
    public String downloadUrl;
    public String error;
    public String emailedTo;
    public Datetime emailedAt;
  }

  @HttpGet
  global static void getGeneration() {
    RestRequest req = RestContext.request;
    RestResponse res = RestContext.response;
    res.addHeader('Content-Type', 'application/json');
    String tail = req.requestURI == null
      ? ''
      : EncodingUtil.urlDecode(req.requestURI.substringAfterLast('/'), 'UTF-8');
    Id generationId = toGenerationId(tail);
    if (generationId == null) {
      respondError(
        res,
        400,
        ODGenerationService.ERR_INVALID_REQUEST,
        'Put the generationId (a Document_Generation__c Id) at the end of the URL: /opendocs/v1/generations/{generationId}.'
      );
      return;
    }
    List<Document_Generation__c> rows = [
      SELECT
        Id,
        Status__c,
        Renderer__c,
        Duration_ms__c,
        Output_File_Id__c,
        Error__c,
        Emailed_To__c,
        Emailed_At__c
      FROM Document_Generation__c
      WHERE Id = :generationId
      WITH USER_MODE
      LIMIT 1
    ];
    if (rows.isEmpty()) {
      respondError(
        res,
        404,
        ERR_GENERATION_NOT_FOUND,
        'Generation ' +
          generationId +
          ' was not found, or you don\'t have access to it.'
      );
      return;
    }
    res.statusCode = 200;
    res.responseBody = Blob.valueOf(JSON.serialize(toGeneration(rows[0])));
  }

  private static Generation toGeneration(Document_Generation__c g) {
    Generation out = new Generation();
    out.generationId = g.Id;
    out.status = g.Status__c;
    out.renderer = g.Renderer__c;
    out.durationMs = g.Duration_ms__c == null
      ? null
      : g.Duration_ms__c.intValue();
    out.error = g.Error__c;
    out.emailedTo = g.Emailed_To__c;
    out.emailedAt = g.Emailed_At__c;
    Id docId = toId(g.Output_File_Id__c);
    if (docId != null) {
      List<ContentVersion> versions = [
        SELECT Id, ContentDocumentId
        FROM ContentVersion
        WHERE ContentDocumentId = :docId AND IsLatest = TRUE
        WITH USER_MODE
        LIMIT 1
      ];
      // A file the caller can't see is left out, like the generation itself.
      if (!versions.isEmpty()) {
        out.contentDocumentId = docId;
        out.contentVersionId = versions[0].Id;
        out.downloadUrl = ODGenerationService.downloadUrl(docId);
      }
    }
    return out;
  }

  private static Id toGenerationId(String value) {
    Id id = toId(value);
    return id != null &&
      id.getSObjectType() == Document_Generation__c.SObjectType
      ? id
      : null;
  }

  private static Id toId(String value) {
    if (String.isBlank(value)) {
      return null;
    }
    try {
      return Id.valueOf(value.trim());
    } catch (Exception e) {
      return null;
    }
  }

  private static void respondError(
    RestResponse res,
    Integer status,
    String code,
    String message
  ) {
    res.statusCode = status;
    res.responseBody = Blob.valueOf(
      JSON.serialize(
        new Map<String, Object>{ 'errorCode' => code, 'message' => message }
      )
    );
  }
}
