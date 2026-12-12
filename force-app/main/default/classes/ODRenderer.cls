/**
 * Server-side renderer: turns a merged HTML document into PDF bytes.
 * Implementations: ODNativeRenderer (Blob.toPdf) and ODHostedRenderer (HTTP service).
 * A renderer may add entries to merged.warnings.
 */
public interface ODRenderer {
  /** PDF bytes for the merged document. Throws ODException on failure. */
  Blob render(ODMergeService.MergeResult merged);

  /** Document_Generation__c.Renderer__c value: Native or Hosted. */
  String name();
}
