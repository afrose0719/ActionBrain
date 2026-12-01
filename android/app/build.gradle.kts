plugins {
    id("com.android.application")
}

android {
    namespace = "app.actionbrain.android"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.actionbrain.android"
        minSdk = 26
        targetSdk = 36
        versionCode = 14
        versionName = "1.0.0"

        // The one website this app is allowed to open (and the only one allowed to talk to the app's bridge).
        val appUrl = providers.gradleProperty("actionbrainUrl").getOrElse("https://action-brain-sigma.vercel.app").trimEnd('/')
        require(appUrl.startsWith("https://")) { "actionbrainUrl must start with https://" }
        buildConfigField("String", "APP_URL", "\"$appUrl\"")
    }

    // Release signing for Google Play (the "upload key"). The key file and passwords are NEVER in this repository: they are read
    // from the owner's own ~/.gradle/gradle.properties (or environment variables). Without them, release builds come out unsigned.
    val uploadStore = providers.gradleProperty("actionbrainUploadStoreFile").orElse(providers.environmentVariable("ACTIONBRAIN_UPLOAD_STORE_FILE"))
    signingConfigs {
        if (uploadStore.isPresent) {
            create("upload") {
                storeFile = file(uploadStore.get())
                storePassword = providers.gradleProperty("actionbrainUploadStorePassword").orElse(providers.environmentVariable("ACTIONBRAIN_UPLOAD_STORE_PASSWORD")).get()
                keyAlias = providers.gradleProperty("actionbrainUploadKeyAlias").orElse(providers.environmentVariable("ACTIONBRAIN_UPLOAD_KEY_ALIAS")).getOrElse("upload")
                keyPassword = providers.gradleProperty("actionbrainUploadKeyPassword").orElse(providers.environmentVariable("ACTIONBRAIN_UPLOAD_KEY_PASSWORD")).get()
            }
        }
    }
    buildTypes {
        getByName("release") {
            if (uploadStore.isPresent) signingConfig = signingConfigs.getByName("upload")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    // Two builds of the same app:
    //  full: also contains the optional "live chat reading" (an Accessibility service). For your own phone.
    //  play: without it, for the Play Store, until Google approves the Accessibility declaration.
    flavorDimensions += "dist"
    productFlavors {
        create("full") {
            dimension = "dist"
            buildConfigField("boolean", "SCREEN_READING", "true")
        }
        create("play") {
            dimension = "dist"
            buildConfigField("boolean", "SCREEN_READING", "false")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    // No libraries on purpose: fewer downloads, nothing to keep updated. Only the tests need one.
    testImplementation("junit:junit:4.13.2")
}
