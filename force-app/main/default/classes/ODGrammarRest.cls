/**
 * REST API: GET /services/apexrest/opendocs/v1/grammar
 * The template tag grammar as compact JSON, from ODTemplateCompiler.grammar(), so clients
 * (sample checker, CLI, agent tools) check tags against the compiler instead of a copy.
 * Response 200: { helpers: { name: [min, max, example?] }, blocks, loopVars, globals, whereOps }.
 * No data access.
 */
@RestResource(urlMapping='/opendocs/v1/grammar')
global with sharing class ODGrammarRest {
  @HttpGet
  global static void getGrammar() {
    RestResponse res = RestContext.response;
    res.addHeader('Content-Type', 'application/json');
    ODRest.respond(res, 200, ODTemplateCompiler.grammar(), false);
  }
}
