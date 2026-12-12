@IsTest
private class ODExceptionTest {
  @IsTest
  static void carriesItsMessage() {
    try {
      throw new ODException('Readable problem');
    } catch (ODException e) {
      Assert.areEqual('Readable problem', e.getMessage());
    }
  }
}
