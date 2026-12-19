/**
 * Readable error raised by Open Documents services. Controllers convert it to AuraHandledException.
 * Virtual so a service can raise a more specific kind (ODHostedRenderer.RetryableException).
 */
public virtual with sharing class ODException extends Exception {
}
