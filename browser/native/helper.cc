// Copyright (c) CleanSlate. Licensed under the MIT License.
// Portions Copyright (c) 2013 The Chromium Embedded Framework Authors.
// See CEF-LICENSE.txt for the license governing those portions.

#include "include/cef_app.h"
#include "include/cef_sandbox_mac.h"
#include "include/wrapper/cef_library_loader.h"

class RendererApp : public CefApp, public CefRenderProcessHandler {
 public:
  CefRefPtr<CefRenderProcessHandler> GetRenderProcessHandler() override { return this; }
  void OnContextCreated(CefRefPtr<CefBrowser> browser, CefRefPtr<CefFrame> frame,
                        CefRefPtr<CefV8Context> context) override {
    if (frame->IsMain()) {
      context->GetGlobal()->SetValue("__cleanSlateBrowserViewId",
          CefV8Value::CreateString("cef:" + std::to_string(browser->GetIdentifier())),
          static_cast<cef_v8_propertyattribute_t>(V8_PROPERTY_ATTRIBUTE_DONTENUM |
              V8_PROPERTY_ATTRIBUTE_READONLY | V8_PROPERTY_ATTRIBUTE_DONTDELETE));
    }
  }
 private:
  IMPLEMENT_REFCOUNTING(RendererApp);
};

int main(int argc, char* argv[]) {
  CefScopedSandboxContext sandbox;
  if (!sandbox.Initialize(argc, argv)) {
    return 1;
  }
  CefScopedLibraryLoader loader;
  if (!loader.LoadInHelper()) {
    return 1;
  }
  return CefExecuteProcess(CefMainArgs(argc, argv), new RendererApp, nullptr);
}
