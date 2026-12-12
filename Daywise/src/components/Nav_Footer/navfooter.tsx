import { Link } from "expo-router";
import Home from "@/app";
import Task from "@/app/page/task";
import Budget from "@/app/page/budget";
import { StyleSheet } from "react-native";
import { View } from "react-native";


export default function Navfooter() {
    return (
        <>
            <View style={styles.View}>
                <Link href='/'>Dashbaord</Link>
                <Link href='/page/task'>Task</Link>
                    <Link href='/page/budget'>Budget</Link>
            </View>
        </>
    );
}

const styles = StyleSheet.create({
     View: {
        backgroundColor: 'blue'
     }
})