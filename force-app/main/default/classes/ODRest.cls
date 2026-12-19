/**
 * Shared helpers for the Open Documents Apex REST resources (ODGenerateRest,
 * ODGenerationStatusRest, ODTemplateLintRest, ODTemplatesRest): JSON body parsing, typed field readers that name the field in their
 * 400 message, the last URL segment, and the JSON response writers. No data access.
 */
public with sharing class ODRest {
  /** Bad input that a resource answers with 400; the message names the field. */
  public class FieldException extends Exception {
  }

  /** The request body as a JSON object; an empty body is an empty map. */
  public static Map<String, Object> parseBody(RestRequest req) {
    try {
      String raw = req.requestBody == null ? '' : req.requestBody.toString();
      return String.isBlank(raw)
        ? new Map<String, Object>()
        : (Map<String, Object>) JSON.deserializeUntyped(raw);
    } catch (Exception e) {
      throw new FieldException('The request body must be a JSON object.');
    }
  }

  /** The URL-decoded last segment of the request URI, or '' when there is no URI. */
  public static String lastSegment(RestRequest req) {
    return req.requestURI == null
      ? ''
      : EncodingUtil.urlDecode(req.requestURI.substringAfterLast('/'), 'UTF-8');
  }

  /** A string field, or null when it is missing. */
  public static String textField(Map<String, Object> body, String key) {
    Object v = body.get(key);
    if (v == null) {
      return null;
    }
    if (!(v instanceof String)) {
      throw new FieldException('"' + key + '" must be a string.');
    }
    return (String) v;
  }

  /** A string holding a Salesforce Id, or null when it is missing or blank. */
  public static Id idField(Map<String, Object> body, String key) {
    Object v = body.get(key);
    String message = '"' + key + '" must be a Salesforce Id, as a string.';
    if (v != null && !(v instanceof String)) {
      throw new FieldException(message);
    }
    String s = (String) v;
    if (String.isBlank(s)) {
      return null;
    }
    try {
      return Id.valueOf(s.trim());
    } catch (Exception e) {
      throw new FieldException(message);
    }
  }

  /** A boolean field, or null when it is missing. */
  public static Boolean booleanField(Map<String, Object> body, String key) {
    Object v = body.get(key);
    if (v != null && !(v instanceof Boolean)) {
      throw new FieldException('"' + key + '" must be true or false.');
    }
    return (Boolean) v;
  }

  /** An ISO 8601 date-time string (as JSON writes a Datetime), or null when it is missing or blank. */
  public static Datetime datetimeField(Map<String, Object> body, String key) {
    Object v = body.get(key);
    String message =
      '"' +
      key +
      '" must be a date and time, as an ISO 8601 string.';
    if (v != null && !(v instanceof String)) {
      throw new FieldException(message);
    }
    String s = (String) v;
    if (String.isBlank(s)) {
      return null;
    }
    try {
      return (Datetime) JSON.deserialize(
        JSON.serialize(s.trim()),
        Datetime.class
      );
    } catch (Exception e) {
      throw new FieldException(message);
    }
  }

  /** The value as an Id, or null when it is blank or not an Id. */
  public static Id toId(String value) {
    if (String.isBlank(value)) {
      return null;
    }
    try {
      return Id.valueOf(value.trim());
    } catch (Exception e) {
      return null;
    }
  }

  /** Writes the status and the body as JSON; suppressNulls leaves out null Apex object fields. */
  public static void respond(
    RestResponse res,
    Integer status,
    Object body,
    Boolean suppressNulls
  ) {
    res.statusCode = status;
    res.responseBody = Blob.valueOf(
      JSON.serialize(body, suppressNulls == true)
    );
  }

  /** Writes { errorCode, message } with the status. */
  public static void respondError(
    RestResponse res,
    Integer status,
    String code,
    String message
  ) {
    respond(
      res,
      status,
      new Map<String, Object>{ 'errorCode' => code, 'message' => message },
      false
    );
  }
}
