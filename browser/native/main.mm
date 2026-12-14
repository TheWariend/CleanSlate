// Copyright (c) CleanSlate. Licensed under the MIT License.
// Portions Copyright (c) 2013 The Chromium Embedded Framework Authors.
// See CEF-LICENSE.txt for the license governing those portions.

#import <Cocoa/Cocoa.h>

#include <cstdio>
#include <cmath>
#include <iostream>
#include <map>
#include <string>
#include <thread>

#include "include/cef_app.h"
#include "include/cef_application_mac.h"
#include "include/cef_command_line.h"
#include "include/cef_id_mappers.h"
#include "include/views/cef_browser_view.h"
#include "include/views/cef_fill_layout.h"
#include "include/views/cef_window.h"
#include "include/wrapper/cef_closure_task.h"
#include "include/wrapper/cef_helpers.h"
#include "include/wrapper/cef_library_loader.h"

namespace {

void Emit(NSDictionary* message) {
  NSData* data = [NSJSONSerialization dataWithJSONObject:message options:0 error:nil];
  if (data) {
    fwrite(data.bytes, 1, data.length, stdout);
    fputc('\n', stdout);
    fflush(stdout);
  }
}

NSString* Text(const CefString& value) {
  return [NSString stringWithUTF8String:value.ToString().c_str()] ?: @"";
}

bool AllowedURL(NSString* value) {
  if (![value isKindOfClass:[NSString class]] || value.length > 32768) {
    return false;
  }
  NSURLComponents* url = [NSURLComponents componentsWithString:value];
  NSString* scheme = url.scheme.lowercaseString;
  return [scheme isEqual:@"https"] || [scheme isEqual:@"http"] ||
         ([scheme isEqual:@"about"] && [value isEqual:@"about:blank"]) ||
         [scheme isEqual:@"chrome"];
}

// CEF's standard Chrome window is always shown, even when WindowInfo.hidden is
// set. A Views window stays unshown until explicitly activated. Each window
// owns exactly one Chrome-style BrowserView, as required by CEF.
class BackgroundWindow : public CefWindowDelegate {
 public:
  explicit BackgroundWindow(CefRefPtr<CefBrowserView> view) : view_(view) {}

  void OnWindowCreated(CefRefPtr<CefWindow> window) override {
    window->SetTitle("CleanSlate Browser");
    window->SetToFillLayout();
    window->AddChildView(view_);
  }

  void OnWindowDestroyed(CefRefPtr<CefWindow> window) override { view_ = nullptr; }

  CefRect GetInitialBounds(CefRefPtr<CefWindow> window) override {
    return CefRect(80, 80, 1100, 780);
  }

  bool CanClose(CefRefPtr<CefWindow> window) override {
    auto browser = view_ ? view_->GetBrowser() : nullptr;
    return !browser || browser->GetHost()->TryCloseBrowser();
  }

  cef_runtime_style_t GetWindowRuntimeStyle() override {
    return CEF_RUNTIME_STYLE_CHROME;
  }

 private:
  CefRefPtr<CefBrowserView> view_;
  IMPLEMENT_REFCOUNTING(BackgroundWindow);
};

class BackgroundView : public CefBrowserViewDelegate {
 public:
  void OnBrowserDestroyed(CefRefPtr<CefBrowserView> view,
                          CefRefPtr<CefBrowser> browser) override {
    if (auto window = view->GetWindow()) { window->Close(); }
  }

 private:
  IMPLEMENT_REFCOUNTING(BackgroundView);
};

class BrowserClient : public CefClient,
                      public CefLifeSpanHandler,
                      public CefDisplayHandler,
                      public CefLoadHandler {
 public:
  CefRefPtr<CefLifeSpanHandler> GetLifeSpanHandler() override { return this; }
  CefRefPtr<CefDisplayHandler> GetDisplayHandler() override { return this; }
  CefRefPtr<CefLoadHandler> GetLoadHandler() override { return this; }

  NSDictionary* State(CefRefPtr<CefBrowser> browser) {
    NSView* view = (__bridge NSView*)browser->GetHost()->GetWindowHandle();
    return @{@"id": @(browser->GetIdentifier()),
             @"windowId": @(view.window ? view.window.windowNumber : 0),
             @"windowVisible": @(view.window.visible),
             @"url": Text(browser->GetMainFrame()->GetURL()),
             @"title": titles_[browser->GetIdentifier()] ?: @"",
             @"loading": @(browser->IsLoading()),
             @"canGoBack": @(browser->CanGoBack()),
             @"canGoForward": @(browser->CanGoForward()),
             @"private": @(browser->GetHost()->GetRequestContext()->GetCachePath().empty())};
  }

  void OnAfterCreated(CefRefPtr<CefBrowser> browser) override {
    CEF_REQUIRE_UI_THREAD();
    browsers_[browser->GetIdentifier()] = browser;
    Emit(@{@"event": @"created", @"tab": State(browser)});
  }

  void OnBeforeClose(CefRefPtr<CefBrowser> browser) override {
    CEF_REQUIRE_UI_THREAD();
    int identifier = browser->GetIdentifier();
    browsers_.erase(identifier);
    titles_.erase(identifier);
    for (auto it = contexts_.begin(); it != contexts_.end();) {
      bool live = false;
      for (const auto& [id, other] : browsers_) {
        if (other->GetHost()->GetRequestContext()->IsSame(it->second)) { live = true; break; }
      }
      if (it->first.starts_with("private:") && !live) { it = contexts_.erase(it); }
      else { ++it; }
    }
    Emit(@{@"event": @"closed", @"id": @(identifier)});
    if (browsers_.empty() && quitting_) {
      CefQuitMessageLoop();
    }
  }

  void OnTitleChange(CefRefPtr<CefBrowser> browser, const CefString& title) override {
    titles_[browser->GetIdentifier()] = Text(title);
    Emit(@{@"event": @"changed", @"tab": State(browser)});
  }

  void OnAddressChange(CefRefPtr<CefBrowser> browser,
                       CefRefPtr<CefFrame> frame,
                       const CefString& url) override {
    if (frame->IsMain()) {
      Emit(@{@"event": @"changed", @"tab": State(browser)});
    }
  }

  void OnLoadEnd(CefRefPtr<CefBrowser> browser,
                 CefRefPtr<CefFrame> frame,
                 int http_status_code) override {
    if (frame->IsMain()) {
      Emit(@{@"event": @"changed", @"tab": State(browser)});
    }
  }

  void OnLoadingStateChange(CefRefPtr<CefBrowser> browser, bool loading,
                            bool can_go_back, bool can_go_forward) override {
    Emit(@{@"event": @"changed", @"tab": State(browser)});
  }

  CefRefPtr<CefBrowser> Find(int identifier) {
    auto found = browsers_.find(identifier);
    return found == browsers_.end() ? nullptr : found->second;
  }

  void Open(NSString* url, NSString* private_session = nil, NSString* profile = nil,
             bool foreground = true, NSNumber* request_id = nil) {
    CEF_REQUIRE_UI_THREAD();
    CefWindowInfo window;
    window.runtime_style = CEF_RUNTIME_STYLE_CHROME;
    CefBrowserSettings settings;
    CefRefPtr<CefRequestContext> context;
    if (private_session.length || profile.length) {
      std::string key = std::string(private_session.length ? "private:" : "workspace:") +
                        (private_session.length ? private_session.UTF8String : profile.UTF8String);
      context = contexts_[key];
      if (!context) {
        CefRequestContextSettings context_settings;
        if (profile.length) {
          NSString* root = Text(CefCommandLine::GetGlobalCommandLine()->GetSwitchValue("user-data-dir"));
          CefString(&context_settings.cache_path) = [[root stringByAppendingPathComponent:[@"Workspace-" stringByAppendingString:profile]] UTF8String];
        }
        context = CefRequestContext::CreateContext(context_settings, nullptr);
        if (!context) {
          if (request_id) {
            Emit(@{@"id": request_id, @"error": @"Could not create the requested browsing context"});
          }
          return;
        }
        contexts_[key] = context;
      }
    }

    auto open_client = ClientForOpen(request_id);
    bool created;
    if (foreground) {
      created = CefBrowserHost::CreateBrowser(window, open_client, url.UTF8String, settings, nullptr, context);
    } else {
      auto view = CefBrowserView::CreateBrowserView(open_client, url.UTF8String, settings,
                                                   nullptr, context, new BackgroundView);
      created = view && CefWindow::CreateTopLevelWindow(new BackgroundWindow(view));
    }
    if (!created && request_id) {
      Emit(@{@"id": request_id, @"error": @"Could not create the requested browser tab"});
    }
  }

  void Quit() {
    CEF_REQUIRE_UI_THREAD();
    quitting_ = true;
    if (browsers_.empty()) {
      CefQuitMessageLoop();
      return;
    }
    auto copy = browsers_;
    for (const auto& [id, browser] : copy) {
      browser->GetHost()->CloseBrowser(false);
    }
  }

  void Request(NSDictionary* request) {
    CEF_REQUIRE_UI_THREAD();
    NSNumber* identifier = request[@"id"];
    NSString* method = request[@"method"];
    NSDictionary* params = request[@"params"];
    if (![identifier isKindOfClass:[NSNumber class]] ||
        ![method isKindOfClass:[NSString class]] ||
        ![params isKindOfClass:[NSDictionary class]]) {
      return;
    }
    if ([method isEqual:@"open"]) {
      NSString* url = params[@"url"] ?: @"chrome://newtab";
      if (!AllowedURL(url)) {
        Emit(@{@"id": identifier, @"error": @"Unsupported browser URL"});
        return;
      }
      NSString* private_session = params[@"privateSession"];
      NSString* profile = params[@"profile"];
      if ((private_session && (![private_session isKindOfClass:[NSString class]] || private_session.length > 512)) ||
          (profile && (![profile isKindOfClass:[NSString class]] || profile.length != 64 ||
                       [profile rangeOfCharacterFromSet:[[NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdef"] invertedSet]].location != NSNotFound)) ||
          (private_session.length && profile.length)) {
        Emit(@{@"id": identifier, @"error": @"Invalid browser profile"});
        return;
      }
      Open(url, private_session, profile, ![params[@"background"] boolValue], identifier);
      return;
    } else if ([method isEqual:@"tabs"]) {
      NSMutableArray* tabs = [NSMutableArray array];
      for (const auto& [id, browser] : browsers_) {
        [tabs addObject:State(browser)];
      }
      Emit(@{@"id": identifier, @"result": tabs});
      return;
    } else if ([method isEqual:@"quit"]) {
      Quit();
    } else {
      NSNumber* tab_id = params[@"tabId"];
      CefRefPtr<CefBrowser> browser = [tab_id isKindOfClass:[NSNumber class]] ? Find(tab_id.intValue) : nullptr;
      if (!browser) {
        Emit(@{@"id": identifier, @"error": @"Browser tab is closed"});
        return;
      }
      if ([method isEqual:@"navigate"] && AllowedURL(params[@"url"])) {
        browser->GetMainFrame()->LoadURL([params[@"url"] UTF8String]);
      } else if ([method isEqual:@"close"]) {
        browser->GetHost()->CloseBrowser(false);
      } else if ([method isEqual:@"back"]) {
        browser->GoBack();
      } else if ([method isEqual:@"forward"]) {
        browser->GoForward();
      } else if ([method isEqual:@"reload"]) {
        browser->Reload();
      } else if ([method isEqual:@"devtools"]) {
        browser->GetHost()->ExecuteChromeCommand(cef_id_for_command_id_name("IDC_DEV_TOOLS"), CEF_WOD_CURRENT_TAB);
      } else if ([method isEqual:@"zoom"] && [params[@"zoomFactor"] isKindOfClass:[NSNumber class]]) {
        double factor = [params[@"zoomFactor"] doubleValue];
        if (std::isfinite(factor) && factor >= 0.25 && factor <= 5) {
          browser->GetHost()->SetZoomLevel(std::log(factor) / std::log(1.2));
        }
      } else if ([method isEqual:@"find"] && [params[@"text"] isKindOfClass:[NSString class]]) {
        browser->GetHost()->Find([params[@"text"] UTF8String], [params[@"forward"] boolValue], [params[@"matchCase"] boolValue], true);
      } else if ([method isEqual:@"stopFind"]) {
        browser->GetHost()->StopFinding(![params[@"keepSelection"] boolValue]);
      } else if ([method isEqual:@"activate"]) {
        browser->GetHost()->SetFocus(true);
        NSView* view = (__bridge NSView*)browser->GetHost()->GetWindowHandle();
        [view.window makeKeyAndOrderFront:nil];
        [NSApp activateIgnoringOtherApps:YES];
      } else {
        Emit(@{@"id": identifier, @"error": @"Unsupported browser command"});
        return;
      }
    }
    Emit(@{@"id": identifier, @"result": @YES});
  }

 private:
  CefRefPtr<CefClient> ClientForOpen(NSNumber* request_id);

  std::map<int, CefRefPtr<CefBrowser>> browsers_;
  std::map<int, NSString*> titles_;
  std::map<std::string, CefRefPtr<CefRequestContext>> contexts_;
  bool quitting_ = false;
  IMPLEMENT_REFCOUNTING(BrowserClient);
};

class OpenRequestClient : public CefClient, public CefLifeSpanHandler {
 public:
  OpenRequestClient(CefRefPtr<BrowserClient> owner, NSNumber* request_id)
      : owner_(owner), request_id_(request_id) {}

  CefRefPtr<CefLifeSpanHandler> GetLifeSpanHandler() override { return this; }
  CefRefPtr<CefDisplayHandler> GetDisplayHandler() override { return owner_->GetDisplayHandler(); }
  CefRefPtr<CefLoadHandler> GetLoadHandler() override { return owner_->GetLoadHandler(); }

  void OnAfterCreated(CefRefPtr<CefBrowser> browser) override {
    owner_->OnAfterCreated(browser);
    if (request_id_) {
      Emit(@{@"id": request_id_, @"result": @(browser->GetIdentifier())});
      request_id_ = nil;
    }
  }

  void OnBeforeClose(CefRefPtr<CefBrowser> browser) override { owner_->OnBeforeClose(browser); }

 private:
  CefRefPtr<BrowserClient> owner_;
  NSNumber* request_id_;
  IMPLEMENT_REFCOUNTING(OpenRequestClient);
};

CefRefPtr<CefClient> BrowserClient::ClientForOpen(NSNumber* request_id) {
  if (request_id) {
    return new OpenRequestClient(this, request_id);
  }
  return this;
}

CefRefPtr<BrowserClient> client;

class InputTask : public CefTask {
 public:
  explicit InputTask(NSDictionary* message) : message_(message) {}
  void Execute() override {
    if (client) {
      if (message_) { client->Request(message_); }
      else { client->Quit(); }
    }
  }
 private:
  NSDictionary* message_;
  IMPLEMENT_REFCOUNTING(InputTask);
};

class BrowserApp : public CefApp, public CefBrowserProcessHandler {
 public:
  CefRefPtr<CefBrowserProcessHandler> GetBrowserProcessHandler() override { return this; }
  CefRefPtr<CefClient> GetDefaultClient() override { return client; }

  void OnContextInitialized() override {
    CEF_REQUIRE_UI_THREAD();
    client = new BrowserClient;
    CefRefPtr<CefCommandLine> command = CefCommandLine::GetGlobalCommandLine();
    NSString* url = Text(command->GetSwitchValue("url"));
    if (url.length && AllowedURL(url)) {
      client->Open(url);
    }
    Emit(@{@"event": @"ready", @"engine": @"cef", @"chromium": @"156.0.8078.48"});
    if (command->HasSwitch("cleanslate-ipc")) {
      std::thread([] {
        std::string line;
        while (std::getline(std::cin, line)) {
          if (line.size() > 1024 * 1024) { break; }
          @autoreleasepool {
            NSData* data = [NSData dataWithBytes:line.data() length:line.size()];
            id request = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
            if ([request isKindOfClass:[NSDictionary class]]) {
              NSDictionary* message = request;
              CefPostTask(TID_UI, new InputTask(message));
            }
          }
        }
        CefPostTask(TID_UI, new InputTask(nil));
      }).detach();
    }
  }

  bool OnAlreadyRunningAppRelaunch(CefRefPtr<CefCommandLine> command,
                                   const CefString& current_directory) override {
    NSString* url = Text(command->GetSwitchValue("url"));
    if (client && AllowedURL(url)) { client->Open(url); }
    return true;
  }

 private:
  IMPLEMENT_REFCOUNTING(BrowserApp);
};

}  // namespace

@interface CleanSlateBrowserApplication : NSApplication <CefAppProtocol> {
  BOOL handlingSendEvent_;
}
@end

@implementation CleanSlateBrowserApplication
- (BOOL)isHandlingSendEvent { return handlingSendEvent_; }
- (void)setHandlingSendEvent:(BOOL)value { handlingSendEvent_ = value; }
- (void)sendEvent:(NSEvent*)event {
  CefScopedSendingEvent scope;
  [super sendEvent:event];
}
- (void)terminate:(id)sender { if (client) { client->Quit(); } }
@end

int main(int argc, char* argv[]) {
  CefScopedLibraryLoader loader;
  if (!loader.LoadInMain()) { return 1; }
  @autoreleasepool {
    [CleanSlateBrowserApplication sharedApplication];
    CefRefPtr<CefCommandLine> command = CefCommandLine::CreateCommandLine();
    command->InitFromArgv(argc, argv);
    CefSettings settings;
    CefString(&settings.root_cache_path) = command->GetSwitchValue("user-data-dir");
    CefString(&settings.cache_path) = command->GetSwitchValue("user-data-dir");
    CefString(&settings.log_file) = command->GetSwitchValue("log-file");
    CefRefPtr<BrowserApp> app = new BrowserApp;
    if (!CefInitialize(CefMainArgs(argc, argv), settings, app, nullptr)) {
      return CefGetExitCode();
    }
    CefRunMessageLoop();
    client = nullptr;
    CefShutdown();
  }
  return 0;
}
