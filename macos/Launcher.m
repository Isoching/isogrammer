// Build on macOS with clang -framework Cocoa -framework ApplicationServices Launcher.m -o Isogrammer.
// Cross-builds use the subset of declarations in CocoaABI.h.
#ifdef ISOGRAMMER_CROSS
#include "CocoaABI.h"
#else
#import <Cocoa/Cocoa.h>
#import <ApplicationServices/ApplicationServices.h>
#endif

@interface IsogrammerDelegate : NSObject {
    NSTask *worker;
    NSFileHandle *commands;
    NSFileHandle *responses;
    NSString *pendingResponse;
    AXUIElementRef liveEditor;
    NSPanel *livePanel;
    NSTextField *liveLabel;
    NSButton *copySuggestion;
    NSTimer *liveTimer;
    NSString *lastLine;
    NSString *suggestion;
    unsigned long revision;
    unsigned quietTicks;
    BOOL waiting;
    BOOL stopping;
    BOOL sent;
}
- (void)send:(NSString *)line;
@end

@implementation IsogrammerDelegate
- (void)failed {
    if (stopping) return;
    stopping = YES;
    NSAlert *alert = [NSAlert new];
    [alert setMessageText:@"Isogrammer 未能启动本机服务"];
    [alert setInformativeText:@"请将完整的 Isogrammer.app 放入“应用程序”后重试。请检查系统版本、磁盘空间及应用是否被系统拦截。"];
    [alert runModal];
    [[NSApplication sharedApplication] terminate:self];
}

- (void)send:(NSString *)line {
    if (!commands || stopping) return;
    @try {
        sent = YES;
        [commands writeData:[[line stringByAppendingString:@"\n"] dataUsingEncoding:4]];
    } @catch (id ignored) { [self failed]; }
}

- (void)showDesk:(id)sender { [self send:@"desk"]; }
- (void)showPDF:(id)sender { [self send:@"pdf"]; }
- (void)showDocument:(id)sender { [self send:@"panel"]; }
- (void)checkWorker:(id)sender {
    if (![worker isRunning]) [self failed];
}
- (void)initialOpen:(id)sender {
    if (!sent) [self showDesk:nil];
}
- (void)sendSelection:(NSPasteboard *)board command:(NSString *)prefix limit:(unsigned long)limit error:(NSString **)error {
    NSString *text = [board stringForType:@"public.utf8-plain-text"];
    if (![text length] || [text length] > limit) {
        if (error) *error = limit == 4000 ? @"请先选中文字，最多 4,000 个字符。" : @"请先选中正文，最多 60,000 个字符。";
        return;
    }
    // Send only an explicit macOS Service selection over the private pipe.
    [self send:[prefix stringByAppendingString:[[text dataUsingEncoding:4] base64EncodedStringWithOptions:0]]];
}
- (void)translateSelection:(NSPasteboard *)board userData:(NSString *)data error:(NSString **)error {
    [self sendSelection:board command:@"selection " limit:4000 error:error];
}
- (void)polishSelection:(NSPasteboard *)board userData:(NSString *)data error:(NSString **)error {
    [self sendSelection:board command:@"polish " limit:4000 error:error];
}
- (void)rewriteSelection:(NSPasteboard *)board userData:(NSString *)data error:(NSString **)error {
    [self sendSelection:board command:@"rewrite " limit:4000 error:error];
}
- (void)polishDocument:(NSPasteboard *)board userData:(NSString *)data error:(NSString **)error {
    [self sendSelection:board command:@"document " limit:60000 error:error];
}

#include "NativeLive.h"

- (void)applicationWillFinishLaunching:(id)notification {
    NSApplication *app = [NSApplication sharedApplication];
    NSMenu *bar = [NSMenu new];
    NSMenuItem *item = [NSMenuItem new];
    [bar addItem:item];
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"Isogrammer"];
    [item setSubmenu:menu];
    [[menu addItemWithTitle:@"写作助手" action:@selector(showDesk:) keyEquivalent:@"1"] setTarget:self];
    [[menu addItemWithTitle:@"PDF 划词翻译" action:@selector(showPDF:) keyEquivalent:@"2"] setTarget:self];
    [[menu addItemWithTitle:@"全文润色" action:@selector(showDocument:) keyEquivalent:@"3"] setTarget:self];
    [[menu addItemWithTitle:@"停止实时润色" action:@selector(endLive:) keyEquivalent:@"4"] setTarget:self];
    [menu addItem:[NSMenuItem separatorItem]];
    [[menu addItemWithTitle:@"退出 Isogrammer" action:@selector(terminate:) keyEquivalent:@"q"] setTarget:app];
    [app setMainMenu:bar];
    NSString *base = [[NSBundle mainBundle] resourcePath];
#if defined(__aarch64__) || defined(__arm64__)
    NSString *binary = @"runtime/arm64/node";
#else
    NSString *binary = @"runtime/x64/node";
#endif
    worker = [NSTask new];
    [worker setLaunchPath:[base stringByAppendingPathComponent:binary]];
    [worker setArguments:[NSArray arrayWithObject:[base stringByAppendingPathComponent:@"app/macos/main.mjs"]]];
    NSPipe *pipe = [NSPipe pipe];
    commands = [[pipe fileHandleForWriting] retain];
    [worker setStandardInput:pipe];
    NSPipe *output = [NSPipe pipe];
    responses = [[output fileHandleForReading] retain];
    [worker setStandardOutput:output];
    if (![worker launchAndReturnError:0]) { [self failed]; return; }
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(readResponse:)
       name:NSFileHandleDataAvailableNotification object:responses];
    [responses waitForDataInBackgroundAndNotify];
    [app setServicesProvider:self];
    [NSTimer scheduledTimerWithTimeInterval:1.0 target:self selector:@selector(checkWorker:) userInfo:nil repeats:YES];
}
- (void)applicationDidFinishLaunching:(id)notification {
    [self performSelector:@selector(initialOpen:) withObject:nil afterDelay:0.35];
}
- (BOOL)applicationShouldHandleReopen:(NSApplication *)app hasVisibleWindows:(BOOL)flag {
    [self showDesk:nil];
    return YES;
}
- (void)applicationWillTerminate:(id)notification {
    stopping = YES;
    [[NSNotificationCenter defaultCenter] removeObserver:self];
    [self endLive:nil];
    [commands closeFile];
    if ([worker isRunning]) [worker terminate];
}
@end

int main(void) {
    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        [app setActivationPolicy:0];
        IsogrammerDelegate *delegate = [IsogrammerDelegate new];
        [app setDelegate:(id)delegate];
        [app run];
    }
    return 0;
}
