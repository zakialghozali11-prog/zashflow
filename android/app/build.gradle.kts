plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.zashflow.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.zashflow.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 2
        versionName = "3.1.0"
    }

    buildFeatures {
        buildConfig = true
    }

    flavorDimensions += "edition"
    productFlavors {
        create("zaki") {
            dimension = "edition"
            applicationId = "com.zashflow.app"
            buildConfigField("String", "APP_FLAVOR", "\"zaki\"")
            buildConfigField("String", "START_PAGE", "\"index.html\"")
        }
        create("niza") {
            dimension = "edition"
            applicationId = "com.zashflow.niza"
            buildConfigField("String", "APP_FLAVOR", "\"niza\"")
            buildConfigField("String", "START_PAGE", "\"niza.html\"")
        }
    }

    signingConfigs {
        create("release") {
            val ksPath = System.getenv("ZASHFLOW_KEYSTORE_PATH") ?: "zashflow-release.p12"
            storeFile = file(ksPath)
            storeType = "PKCS12"
            storePassword = System.getenv("ZASHFLOW_STORE_PASS") ?: "zashflow123"
            keyAlias = System.getenv("ZASHFLOW_KEY_ALIAS") ?: "zashflow"
            keyPassword = System.getenv("ZASHFLOW_KEY_PASS") ?: "zashflow123"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            isDebuggable = true
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

val webSourceDir = rootProject.projectDir.parentFile

val syncWebAssets by tasks.registering(Copy::class) {
    from(webSourceDir) {
        include(
            "index.html",
            "niza.html",
            "styles.css",
            "app.js",
            "reminder-worker.js",
            "icon.svg",
            "icon-pink.svg",
            "icon-light.svg",
            "icon-dark.svg",
            "icon-pink-light.svg",
            "icon-pink-dark.svg",
            "icon-blue.png",
            "icon-pink.png",
            "icon-blue-any.png",
            "icon-pink-any.png",
            "badge.png",
            "blank.png"
        )
    }
    into(layout.projectDirectory.dir("src/main/assets/www"))
}

tasks.named("preBuild").configure {
    dependsOn(syncWebAssets)
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.0")
}
