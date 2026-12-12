import { Text, ScrollView } from "react-native";
import { StyleSheet } from "react-native";
import { View } from "react-native";

export default function Budgetpage(){
    return(
        <>
        <View style={styles.container}>
            <Text style={styles.text}>Budget Page</Text>
        </View>
        </>
    );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  text: {
    fontSize: 50
  }
});