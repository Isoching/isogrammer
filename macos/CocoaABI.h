// Only used when cross-compiling the launcher without a local macOS SDK.
// The release binary links to Apple's system frameworks at their normal paths.
#define nil ((id)0)
#define YES ((BOOL)1)
#define NO ((BOOL)0)
#if defined(__aarch64__) || defined(__arm64__)
typedef _Bool BOOL;
#else
typedef signed char BOOL;
#endif
@class NSString, NSData, NSMenuItem, NSMenu, NSFileHandle, NSArray;
typedef struct {double x,y;} NSPoint;
typedef struct {double width,height;} NSSize;
typedef struct {NSPoint origin;NSSize size;} NSRect;
#define NSMakeRect(x,y,w,h) ((NSRect){{x,y},{w,h}})
typedef const void *CFTypeRef;
typedef const void *CFStringRef;
typedef long CFIndex;
typedef struct {CFIndex location,length;} CFRange;
typedef unsigned char Boolean;
typedef const struct __AXUIElement *AXUIElementRef;
typedef const struct __AXValue *AXValueRef;
#define kAXValueCFRangeType 4
#define kAXErrorSuccess 0
extern Boolean AXIsProcessTrusted(void);
extern AXUIElementRef AXUIElementCreateSystemWide(void);
extern int AXUIElementSetMessagingTimeout(AXUIElementRef, float);
extern int AXUIElementCopyAttributeValue(AXUIElementRef,CFStringRef,CFTypeRef*);
extern int AXUIElementCopyParameterizedAttributeValue(AXUIElementRef,CFStringRef,CFTypeRef,CFTypeRef*);
extern int AXUIElementIsAttributeSettable(AXUIElementRef,CFStringRef,Boolean*);
extern unsigned AXValueGetType(AXValueRef);
extern Boolean AXValueGetValue(AXValueRef,unsigned,void*);
extern unsigned long AXValueGetTypeID(void);
extern unsigned long AXUIElementGetTypeID(void);
extern unsigned long CFGetTypeID(CFTypeRef);
extern unsigned long CFNumberGetTypeID(void);
extern unsigned long CFStringGetTypeID(void);
extern Boolean CFEqual(CFTypeRef,CFTypeRef);
extern void CFRelease(CFTypeRef);
extern NSString * const NSFileHandleDataAvailableNotification;
__attribute__((objc_root_class))
@interface NSObject { Class isa; }
+ (instancetype)alloc;
+ (instancetype)new;
- (instancetype)retain;
- (void)release;
- (instancetype)autorelease;
- (void)performSelector:(SEL)selector withObject:(id)value afterDelay:(double)delay;
@end
@interface NSString : NSObject
+ (instancetype)stringWithFormat:(NSString *)fmt,...;
- (instancetype)initWithData:(NSData *)data encoding:(unsigned long)encoding;
- (BOOL)isEqualToString:(NSString *)text;
- (NSArray *)componentsSeparatedByString:(NSString *)sep;
- (unsigned long)length;
- (NSString *)stringByAppendingString:(NSString *)string;
- (NSString *)stringByAppendingPathComponent:(NSString *)component;
- (NSData *)dataUsingEncoding:(unsigned long)encoding;
@end
@interface NSData : NSObject
- (unsigned long)length;
- (instancetype)initWithBase64EncodedString:(NSString *)v options:(unsigned long)o;
- (NSString *)base64EncodedStringWithOptions:(unsigned long)options;
@end
@interface NSArray : NSObject
+ (instancetype)arrayWithObject:(id)value;
- (unsigned long)count;
- (id)objectAtIndex:(unsigned long)i;
- (id)lastObject;
@end
@interface NSNumber : NSObject
+ (NSNumber *)numberWithLong:(long)n;
@end
@interface NSNotificationCenter : NSObject
+ (NSNotificationCenter *)defaultCenter;
- (void)addObserver:(id)o selector:(SEL)s name:(NSString *)n object:(id)obj;
- (void)removeObserver:(id)o;
@end
@interface NSBundle : NSObject
+ (NSBundle *)mainBundle;
- (NSString *)resourcePath;
@end
@interface NSApplication : NSObject
+ (NSApplication *)sharedApplication;
- (BOOL)setActivationPolicy:(long)policy;
- (void)setMainMenu:(NSMenu *)menu;
- (void)setDelegate:(id)delegate;
- (void)setServicesProvider:(id)provider;
- (void)terminate:(id)sender;
- (void)run;
@end
@interface NSAlert : NSObject
- (void)setMessageText:(NSString *)text;
- (void)setInformativeText:(NSString *)text;
- (long)runModal;
@end
@interface NSPasteboard : NSObject
+ (NSPasteboard *)generalPasteboard;
- (long)clearContents;
- (BOOL)setString:(NSString *)s forType:(NSString *)t;
- (NSString *)stringForType:(NSString *)type;
@end
@interface NSScreen : NSObject
+ (NSScreen *)mainScreen;
- (NSRect)visibleFrame;
@end
@interface NSView : NSObject
- (void)setFrame:(NSRect)frame;
- (void)addSubview:(NSView *)v;
@end
@interface NSTextField : NSView
+ (NSTextField *)wrappingLabelWithString:(NSString *)s;
- (void)setStringValue:(NSString *)s;
- (void)setToolTip:(NSString *)s;
@end
@interface NSButton : NSView
+ (NSButton *)buttonWithTitle:(NSString *)t target:(id)target action:(SEL)action;
- (void)setEnabled:(BOOL)enabled;
@end
@interface NSPanel : NSObject
- (instancetype)initWithContentRect:(NSRect)r styleMask:(unsigned long)m backing:(unsigned long)b defer:(BOOL)d;
- (NSView *)contentView;
- (void)setTitle:(NSString *)s;
- (void)setFloatingPanel:(BOOL)b;
- (void)setHidesOnDeactivate:(BOOL)b;
- (void)setBecomesKeyOnlyIfNeeded:(BOOL)b;
- (void)orderFrontRegardless;
- (void)orderOut:(id)sender;
@end
@interface NSMenu : NSObject
- (instancetype)initWithTitle:(NSString *)title;
- (void)addItem:(NSMenuItem *)item;
- (NSMenuItem *)addItemWithTitle:(NSString *)t action:(SEL)sel keyEquivalent:(NSString *)key;
@end
@interface NSMenuItem : NSObject
+ (NSMenuItem *)separatorItem;
- (void)setSubmenu:(NSMenu *)menu;
- (void)setTarget:(id)target;
@end
@interface NSTask : NSObject
- (void)setLaunchPath:(NSString *)path;
- (void)setArguments:(NSArray *)args;
- (void)setStandardInput:(id)value;
- (void)setStandardOutput:(id)value;
- (BOOL)launchAndReturnError:(id *)error;
- (BOOL)isRunning;
- (void)terminate;
@end
@interface NSPipe : NSObject
+ (NSPipe *)pipe;
- (NSFileHandle *)fileHandleForWriting;
- (NSFileHandle *)fileHandleForReading;
@end
@interface NSFileHandle : NSObject
- (void)writeData:(NSData *)data;
- (void)waitForDataInBackgroundAndNotify;
- (NSData *)availableData;
- (void)closeFile;
@end
@interface NSTimer : NSObject
- (void)invalidate;
+ (NSTimer *)scheduledTimerWithTimeInterval:(double)time target:(id)target selector:(SEL)selector userInfo:(id)info repeats:(BOOL)repeats;
@end
