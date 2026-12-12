#import <UIKit/UIKit.h>

// UIKit scenes are available on every supported OS (iOS 14+). SDK 51's
// AppDelegate still creates the React window; attach that same window to its scene.
@interface YinxinleLegacySceneDelegate : UIResponder <UIWindowSceneDelegate>
@property(nonatomic, strong) UIWindow *window;
@end

@implementation YinxinleLegacySceneDelegate
- (void)scene:(UIScene *)scene
    willConnectToSession:(UISceneSession *)session
    options:(UISceneConnectionOptions *)connectionOptions {
  if (![scene isKindOfClass:[UIWindowScene class]]) return;
  id<UIApplicationDelegate> app = UIApplication.sharedApplication.delegate;
  UIWindow *window = app.window;
  if (!window) {
    window = [[UIWindow alloc] initWithWindowScene:(UIWindowScene *)scene];
    app.window = window;
  } else {
    window.windowScene = (UIWindowScene *)scene;
  }
  self.window = window;
  [window makeKeyAndVisible];
  if (connectionOptions.URLContexts.count) [self scene:scene openURLContexts:connectionOptions.URLContexts];
}

- (void)scene:(UIScene *)scene openURLContexts:(NSSet<UIOpenURLContext *> *)URLContexts {
  id<UIApplicationDelegate> app = UIApplication.sharedApplication.delegate;
  if (![app respondsToSelector:@selector(application:openURL:options:)]) return;
  for (UIOpenURLContext *context in URLContexts) {
    NSMutableDictionary *options = [NSMutableDictionary new];
    if (context.options.sourceApplication) options[UIApplicationOpenURLOptionsSourceApplicationKey] = context.options.sourceApplication;
    if (context.options.annotation) options[UIApplicationOpenURLOptionsAnnotationKey] = context.options.annotation;
    options[UIApplicationOpenURLOptionsOpenInPlaceKey] = @(context.options.openInPlace);
    [app application:UIApplication.sharedApplication openURL:context.URL options:options];
  }
}

- (void)scene:(UIScene *)scene continueUserActivity:(NSUserActivity *)userActivity {
  id<UIApplicationDelegate> app = UIApplication.sharedApplication.delegate;
  if ([app respondsToSelector:@selector(application:continueUserActivity:restorationHandler:)]) {
    [app application:UIApplication.sharedApplication continueUserActivity:userActivity restorationHandler:^(NSArray<id<UIUserActivityRestoring>> *objects) {}];
  }
}
@end
